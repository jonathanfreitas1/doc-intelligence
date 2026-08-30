/**
 * Integração do repositório contra PostgreSQL real.
 *
 * Até aqui, a deduplicação só tinha sido provada contra um dublê em memória
 * que eu mesmo escrevi — o que prova pouco. O que importa neste arquivo é o
 * teste de CONCORRÊNCIA: dois recebimentos simultâneos do mesmo conteúdo,
 * disputando de verdade, com o banco arbitrando (RNF-42, RNF-45, CA15).
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { novoDocumento } from '../../src/domain/documento.js';
import { criarClientePrisma } from '../../src/infrastructure/postgres/cliente.js';
import { PostgresDocumentoRepositorio } from '../../src/infrastructure/postgres/documento-repositorio.js';
import type { EntradaDoRegistro } from '../../src/ports/documento-repositorio.js';

const prisma = criarClientePrisma(process.env.DATABASE_URL as string);
const repositorio = new PostgresDocumentoRepositorio(prisma);

const AGORA = new Date('2026-08-30T12:00:00Z');
let sequencia = 0;

function hashFicticio(semente: string): string {
  return semente.padEnd(64, '0').slice(0, 64);
}

function entrada(ajustes: { hash?: string; canal?: 'whatsapp' | 'email'; chaveIdempotencia?: string | null } = {}): EntradaDoRegistro {
  sequencia += 1;
  const sufixo = String(sequencia).padStart(6, '0');
  return {
    candidato: novoDocumento({
      id: `doc-${sufixo}`,
      hashConteudo: ajustes.hash ?? hashFicticio(`hash-${sufixo}-`),
      nomeOriginal: 'documento-ficticio.jpg',
      mimeType: 'image/jpeg',
      tamanhoBytes: 1_234,
      chaveArmazenamento: `doc-${sufixo}.jpg`,
      agora: AGORA,
    }),
    recebimento: {
      id: `rec-${sufixo}`,
      canal: ajustes.canal ?? 'whatsapp',
      referenciaExterna: null,
      chaveIdempotencia: ajustes.chaveIdempotencia ?? null,
      nomeArquivoEnviado: 'documento-ficticio.jpg',
      recebidoPor: 'atendimento',
      recebidoEm: AGORA,
    },
    tarefa: { id: `tar-${sufixo}`, correlationId: `corr-${sufixo}`, visivelEm: AGORA },
  };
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

describe('registrarRecebimento — criação (RF-M4)', () => {
  it('cria documento, recebimento e tarefa na mesma transação', async () => {
    const resultado = await repositorio.registrarRecebimento(entrada());

    expect(resultado.situacao).toBe('CRIADO');
    expect(resultado.totalDeRecebimentos).toBe(1);

    expect(await prisma.documento.count()).toBe(1);
    expect(await prisma.recebimento.count()).toBe(1);
    expect(await prisma.tarefa.count()).toBe(1);
  });

  it('a tarefa nasce PENDENTE e visível, pronta para ser reivindicada', async () => {
    await repositorio.registrarRecebimento(entrada());
    const tarefa = await prisma.tarefa.findFirstOrThrow();

    expect(tarefa.estado).toBe('PENDENTE');
    expect(tarefa.tentativas).toBe(0);
    expect(tarefa.reservadaPor).toBeNull();
  });

  it('o primeiro recebimento nunca é marcado como duplicata', async () => {
    await repositorio.registrarRecebimento(entrada());
    const recebimento = await prisma.recebimento.findFirstOrThrow();
    expect(recebimento.foiDuplicata).toBe(false);
  });
});

describe('registrarRecebimento — deduplicação (ADR-007)', () => {
  const MESMO = hashFicticio('conteudo-repetido-');

  it('o mesmo hash não cria segundo documento nem segunda tarefa', async () => {
    await repositorio.registrarRecebimento(entrada({ hash: MESMO }));
    const segundo = await repositorio.registrarRecebimento(entrada({ hash: MESMO }));

    expect(segundo.situacao).toBe('DUPLICATA');
    expect(segundo.totalDeRecebimentos).toBe(2);

    expect(await prisma.documento.count()).toBe(1);
    expect(await prisma.recebimento.count()).toBe(2);
    // A afirmação que vale dinheiro: nenhum trabalho novo foi criado.
    expect(await prisma.tarefa.count()).toBe(1);
  });

  it('preserva a proveniência de cada reenvio', async () => {
    await repositorio.registrarRecebimento(entrada({ hash: MESMO, canal: 'whatsapp' }));
    await repositorio.registrarRecebimento(entrada({ hash: MESMO, canal: 'email' }));

    const recebimentos = await prisma.recebimento.findMany({ orderBy: { id: 'asc' } });
    expect(recebimentos.map((r) => r.canal)).toEqual(['whatsapp', 'email']);
    expect(recebimentos.map((r) => r.foiDuplicata)).toEqual([false, true]);
  });

  it('devolve sempre o documento original, não o candidato descartado', async () => {
    const primeiro = await repositorio.registrarRecebimento(entrada({ hash: MESMO }));
    const segundo = await repositorio.registrarRecebimento(entrada({ hash: MESMO }));

    expect(segundo.documento.id).toBe(primeiro.documento.id);
  });
});

describe('registrarRecebimento — concorrência real (RNF-45, CA15)', () => {
  it('dois envios simultâneos do mesmo conteúdo produzem UM documento', async () => {
    // O cenário exato do enunciado: o cliente reenvia por insegurança e o
    // atendimento reenvia por precaução — possivelmente ao mesmo tempo.
    // Um SELECT antes do INSERT deixaria os dois passarem.
    const MESMO = hashFicticio('corrida-de-verdade-');

    const [a, b] = await Promise.all([
      repositorio.registrarRecebimento(entrada({ hash: MESMO })),
      repositorio.registrarRecebimento(entrada({ hash: MESMO })),
    ]);

    const situacoes = [a.situacao, b.situacao].sort();
    expect(situacoes).toEqual(['CRIADO', 'DUPLICATA']);

    expect(await prisma.documento.count()).toBe(1);
    expect(await prisma.recebimento.count()).toBe(2);
    expect(await prisma.tarefa.count()).toBe(1);
    expect(a.documento.id).toBe(b.documento.id);
  });

  it('aguenta cinco envios simultâneos sem criar duplicata nem estourar', async () => {
    const MESMO = hashFicticio('cinco-ao-mesmo-tempo-');

    const resultados = await Promise.all(
      Array.from({ length: 5 }, () => repositorio.registrarRecebimento(entrada({ hash: MESMO }))),
    );

    expect(resultados.filter((r) => r.situacao === 'CRIADO')).toHaveLength(1);
    expect(await prisma.documento.count()).toBe(1);
    expect(await prisma.tarefa.count()).toBe(1);
    expect(await prisma.recebimento.count()).toBe(5);
  });
});

describe('consultas', () => {
  it('busca por id e por hash devolvem o mesmo documento', async () => {
    const { documento } = await repositorio.registrarRecebimento(entrada());

    const porId = await repositorio.buscarPorId(documento.id);
    const porHash = await repositorio.buscarPorHash(documento.hashConteudo);

    expect(porId?.id).toBe(documento.id);
    expect(porHash?.id).toBe(documento.id);
    expect(porId?.tamanhoBytes).toBe(1_234);
  });

  it('devolve null em vez de lançar quando não existe', async () => {
    expect(await repositorio.buscarPorId('inexistente')).toBeNull();
    expect(await repositorio.buscarPorHash(hashFicticio('nada-'))).toBeNull();
  });

  it('lista os recebimentos em ordem cronológica', async () => {
    const MESMO = hashFicticio('varios-recebimentos-');
    const primeiro = await repositorio.registrarRecebimento(entrada({ hash: MESMO }));
    await repositorio.registrarRecebimento(entrada({ hash: MESMO, canal: 'email' }));

    const recebimentos = await repositorio.listarRecebimentos(primeiro.documento.id);
    expect(recebimentos).toHaveLength(2);
    expect(recebimentos[0]?.canal).toBe('whatsapp');
  });

  it('encontra o recebimento por chave de idempotência', async () => {
    await repositorio.registrarRecebimento(entrada({ chaveIdempotencia: 'req-abc' }));

    const achado = await repositorio.buscarPorChaveDeIdempotencia('req-abc');
    expect(achado?.chaveIdempotencia).toBe('req-abc');
    expect(await repositorio.buscarPorChaveDeIdempotencia('req-inexistente')).toBeNull();
  });
});

describe('invariantes que o BANCO garante, e não a aplicação', () => {
  it('recusa duas extrações vigentes para o mesmo documento', async () => {
    // Índice único parcial. Sem ele, um bug de concorrência produziria duas
    // "vigentes" e a leitura passaria a depender de sorte (ADR-008).
    const { documento } = await repositorio.registrarRecebimento(entrada());

    const extracao = (versao: number) => ({
      id: `ext-${documento.id}-${versao}`,
      documentoId: documento.id,
      versao,
      vigente: true,
      origem: 'IA' as const,
      tipoDocumento: 'COMPROVANTE_RESIDENCIA' as const,
      campos: { titular: 'Fulana Fictícia' },
      confiancaPorCampo: { titular: 0.95 },
      schemaVersao: 1,
      criadaEm: AGORA,
    });

    await prisma.extracao.create({ data: extracao(1) });
    await expect(prisma.extracao.create({ data: extracao(2) })).rejects.toThrow();
  });

  it('permite várias extrações se apenas uma for vigente', async () => {
    const { documento } = await repositorio.registrarRecebimento(entrada());
    const base = {
      documentoId: documento.id,
      origem: 'IA' as const,
      tipoDocumento: 'COMPROVANTE_RESIDENCIA' as const,
      campos: {},
      schemaVersao: 1,
      criadaEm: AGORA,
    };

    await prisma.extracao.create({ data: { ...base, id: 'ext-a', versao: 1, vigente: false } });
    await prisma.extracao.create({ data: { ...base, id: 'ext-b', versao: 2, vigente: true } });

    expect(await prisma.extracao.count({ where: { documentoId: documento.id } })).toBe(2);
  });

  it('recusa extração humana com confiança preenchida', async () => {
    // Pessoa não tem confiança probabilística; um número ali seria mentira.
    const { documento } = await repositorio.registrarRecebimento(entrada());

    await expect(
      prisma.extracao.create({
        data: {
          id: 'ext-humana',
          documentoId: documento.id,
          versao: 1,
          vigente: true,
          origem: 'HUMANA',
          tipoDocumento: 'COMPROVANTE_RESIDENCIA',
          campos: { titular: 'Corrigido por pessoa' },
          confiancaPorCampo: { titular: 1 },
          schemaVersao: 1,
          criadaEm: AGORA,
        },
      }),
    ).rejects.toThrow();
  });

  it('recusa documento com tamanho zero', async () => {
    await expect(
      prisma.documento.create({
        data: {
          id: 'doc-vazio',
          hashConteudo: hashFicticio('vazio-'),
          nomeOriginal: 'vazio.jpg',
          mimeType: 'image/jpeg',
          tamanhoBytes: BigInt(0),
          chaveArmazenamento: 'doc-vazio.jpg',
          estado: 'RECEBIDO',
          criadoEm: AGORA,
          atualizadoEm: AGORA,
        },
      }),
    ).rejects.toThrow();
  });

  it('recusa documento PROCESSADO sem tipo e sem destino', async () => {
    // Estado que mente sobre o próprio conteúdo é fonte clássica de bug.
    await expect(
      prisma.documento.create({
        data: {
          id: 'doc-mentiroso',
          hashConteudo: hashFicticio('mentiroso-'),
          nomeOriginal: 'x.jpg',
          mimeType: 'image/jpeg',
          tamanhoBytes: BigInt(10),
          chaveArmazenamento: 'doc-mentiroso.jpg',
          estado: 'PROCESSADO',
          criadoEm: AGORA,
          atualizadoEm: AGORA,
        },
      }),
    ).rejects.toThrow();
  });

  it('permite vários recebimentos sem chave de idempotência', async () => {
    // Índice único parcial: NULL não colide com NULL.
    await repositorio.registrarRecebimento(entrada({ chaveIdempotencia: null }));
    await repositorio.registrarRecebimento(entrada({ chaveIdempotencia: null }));
    expect(await prisma.recebimento.count()).toBe(2);
  });

  it('recusa a mesma chave de idempotência duas vezes', async () => {
    await repositorio.registrarRecebimento(entrada({ chaveIdempotencia: 'req-unica' }));
    await expect(
      repositorio.registrarRecebimento(entrada({ chaveIdempotencia: 'req-unica' })),
    ).rejects.toThrow();
  });
});
