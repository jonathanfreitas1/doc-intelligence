/**
 * A fila contra PostgreSQL real.
 *
 * O teste que justifica esta suíte é o de concorrência (CA10): quatro workers
 * disputando cem tarefas, e cada tarefa executada exatamente uma vez. É a
 * propriedade que `FOR UPDATE SKIP LOCKED` compra, e que nenhum dublê em
 * memória consegue provar.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { criarClientePrisma } from '../../src/infrastructure/postgres/cliente.js';
import { PostgresFilaDeTrabalho } from '../../src/infrastructure/postgres/fila-de-trabalho.js';

const prisma = criarClientePrisma(process.env.DATABASE_URL as string);
const AGORA = new Date('2026-08-30T12:00:00Z');

function filaCom(leaseMs: number): PostgresFilaDeTrabalho {
  return new PostgresFilaDeTrabalho(prisma, { leaseMs });
}

const fila = filaCom(300_000);

/** Cria N documentos, cada um com sua tarefa PENDENTE. */
async function semear(quantidade: number, visivelEm: Date = AGORA): Promise<string[]> {
  const ids: string[] = [];

  for (let i = 0; i < quantidade; i += 1) {
    const sufixo = String(i).padStart(6, '0');
    const documentoId = `doc-${sufixo}`;

    await prisma.documento.create({
      data: {
        id: documentoId,
        hashConteudo: `${sufixo}`.padEnd(64, 'a'),
        nomeOriginal: 'ficticio.jpg',
        mimeType: 'image/jpeg',
        tamanhoBytes: BigInt(100),
        chaveArmazenamento: `${documentoId}.jpg`,
        estado: 'RECEBIDO',
        criadoEm: AGORA,
        atualizadoEm: AGORA,
      },
    });

    await prisma.tarefa.create({
      data: {
        id: `tar-${sufixo}`,
        documentoId,
        estado: 'PENDENTE',
        visivelEm,
        correlationId: `corr-${sufixo}`,
      },
    });

    ids.push(`tar-${sufixo}`);
  }

  return ids;
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "evento_auditoria", "item_conferencia", "extracao", ' +
      '"tentativa_processamento", "tarefa", "recebimento", "documento" CASCADE',
  );
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('reivindicar', () => {
  it('entrega a tarefa e a marca como reservada numa única instrução', async () => {
    await semear(1);
    const [tarefa] = await fila.reivindicar('worker-a', 1);

    expect(tarefa).toBeDefined();
    expect(tarefa?.documentoId).toBe('doc-000000');
    expect(tarefa?.correlationId).toBe('corr-000000');

    const linha = await prisma.tarefa.findFirstOrThrow();
    expect(linha.estado).toBe('EM_EXECUCAO');
    expect(linha.reservadaPor).toBe('worker-a');
    expect(linha.reservadaAte).not.toBeNull();
  });

  it('incrementa tentativas no claim, e não na conclusão', async () => {
    // Assim um documento venenoso que derruba o worker esgota as tentativas e
    // para, em vez de matar workers para sempre.
    await semear(1);
    const [tarefa] = await fila.reivindicar('worker-a', 1);
    expect(tarefa?.tentativas).toBe(1);

    await fila.reagendar(tarefa!.id, 'worker-a', AGORA);
    const [denovo] = await fila.reivindicar('worker-a', 1);
    expect(denovo?.tentativas).toBe(2);
  });

  it('não entrega a mesma tarefa duas vezes', async () => {
    await semear(1);
    const primeira = await fila.reivindicar('worker-a', 5);
    const segunda = await fila.reivindicar('worker-b', 5);

    expect(primeira).toHaveLength(1);
    expect(segunda).toHaveLength(0);
  });

  it('respeita visivel_em: tarefa em backoff não é entregue', async () => {
    const futuro = new Date(Date.now() + 60_000);
    await semear(1, futuro);

    expect(await fila.reivindicar('worker-a', 5)).toHaveLength(0);
  });

  it('entrega em ordem de prioridade e depois de chegada', async () => {
    await semear(3);
    await prisma.tarefa.update({ where: { id: 'tar-000002' }, data: { prioridade: 10 } });

    const [primeira] = await fila.reivindicar('worker-a', 1);
    expect(primeira?.id).toBe('tar-000002');
  });

  it('respeita o limite do lote', async () => {
    await semear(10);
    expect(await fila.reivindicar('worker-a', 3)).toHaveLength(3);
  });
});

describe('concorrência entre workers (CA10, RNF-44)', () => {
  it('quatro workers e cem tarefas: cada tarefa sai exatamente uma vez', async () => {
    await semear(100);

    const reivindicacoes = await Promise.all(
      ['w1', 'w2', 'w3', 'w4'].map(async (worker) => {
        const obtidas: string[] = [];
        // Cada worker reivindica até a fila secar, como faria o laço real.
        for (;;) {
          const lote = await fila.reivindicar(worker, 5);
          if (lote.length === 0) break;
          obtidas.push(...lote.map((t) => t.id));
        }
        return obtidas;
      }),
    );

    const todas = reivindicacoes.flat();
    const distintas = new Set(todas);

    expect(todas).toHaveLength(100);
    // A afirmação central: nenhuma tarefa foi entregue a dois workers.
    expect(distintas.size).toBe(100);

    expect(await prisma.tarefa.count({ where: { estado: 'EM_EXECUCAO' } })).toBe(100);
  });

  it('distribui o trabalho, em vez de um worker levar tudo', async () => {
    await semear(40);

    const porWorker = await Promise.all(
      ['w1', 'w2', 'w3', 'w4'].map(async (worker) => {
        let total = 0;
        for (;;) {
          const lote = await fila.reivindicar(worker, 2);
          if (lote.length === 0) break;
          total += lote.length;
        }
        return total;
      }),
    );

    expect(porWorker.reduce((a, b) => a + b, 0)).toBe(40);
    // SKIP LOCKED faz cada worker pular o que o outro travou; nenhum fica ocioso
    // esperando enquanto há trabalho disponível.
    expect(porWorker.filter((n) => n > 0).length).toBeGreaterThan(1);
  });
});

describe('desfecho da tarefa', () => {
  it('concluir tira a tarefa da fila', async () => {
    await semear(1);
    const [tarefa] = await fila.reivindicar('worker-a', 1);
    await fila.concluir(tarefa!.id, 'worker-a');

    const linha = await prisma.tarefa.findFirstOrThrow();
    expect(linha.estado).toBe('CONCLUIDA');
    expect(linha.reservadaPor).toBeNull();
  });

  it('reagendar devolve à fila, invisível até o instante do backoff', async () => {
    await semear(1);
    const [tarefa] = await fila.reivindicar('worker-a', 1);

    const daquiAPouco = new Date(Date.now() + 30_000);
    await fila.reagendar(tarefa!.id, 'worker-a', daquiAPouco);

    expect(await fila.reivindicar('worker-b', 5)).toHaveLength(0);
    expect((await prisma.tarefa.findFirstOrThrow()).estado).toBe('PENDENTE');
  });

  it('falhar registra a categoria do erro', async () => {
    await semear(1);
    const [tarefa] = await fila.reivindicar('worker-a', 1);
    await fila.falhar(tarefa!.id, 'worker-a', 'INDISPONIVEL');

    const linha = await prisma.tarefa.findFirstOrThrow();
    expect(linha.estado).toBe('FALHA');
    expect(linha.ultimoErroCategoria).toBe('INDISPONIVEL');
  });

  it('um worker não conclui a tarefa que outro reivindicou', async () => {
    // Proteção contra a corrida entre expiração de lease e conclusão: a
    // conclusão do worker antigo afeta zero linhas, em vez de sobrescrever o
    // trabalho do novo (docs/10 §10.4).
    await semear(1);
    const [tarefa] = await fila.reivindicar('worker-a', 1);

    await fila.concluir(tarefa!.id, 'worker-intruso');

    expect((await prisma.tarefa.findFirstOrThrow()).estado).toBe('EM_EXECUCAO');
  });
});

describe('recuperação de órfãs (RNF-51)', () => {
  it('devolve à fila o que ficou preso em worker morto', async () => {
    // Lease de 1ms: simula o worker que morreu logo depois de reivindicar.
    const filaCurta = filaCom(1);
    await semear(3);
    await filaCurta.reivindicar('worker-que-morreu', 3);

    await new Promise((r) => setTimeout(r, 30));
    const recuperadas = await filaCurta.recuperarOrfas(new Date());

    expect(recuperadas).toBe(3);
    expect(await fila.reivindicar('worker-vivo', 5)).toHaveLength(3);
  });

  it('não mexe em tarefa cujo lease ainda vale', async () => {
    await semear(2);
    await fila.reivindicar('worker-ocupado', 2);

    expect(await fila.recuperarOrfas(new Date())).toBe(0);
    expect(await prisma.tarefa.count({ where: { estado: 'EM_EXECUCAO' } })).toBe(2);
  });
});

describe('medição da fila (docs/11 §11.3)', () => {
  it('conta pendentes e em execução', async () => {
    await semear(5);
    await fila.reivindicar('worker-a', 2);

    const medida = await fila.medir();
    expect(medida.pendentes).toBe(3);
    expect(medida.emExecucao).toBe(2);
  });

  it('mede a idade do item mais antigo — "está lento" vira número', async () => {
    await semear(1);
    const medida = await fila.medir();
    expect(medida.idadeMaisAntigaMs).toBeGreaterThan(0);
  });

  it('devolve idade nula quando não há nada na fila', async () => {
    const medida = await fila.medir();
    expect(medida).toEqual({ pendentes: 0, emExecucao: 0, idadeMaisAntigaMs: null });
  });
});
