/**
 * Processamento completo contra infraestrutura real.
 *
 * É aqui que a fatia vertical fecha: o documento sai de RECEBIDO, passa pelas
 * duas etapas do extrator, e termina em PROCESSADO ou AGUARDANDO_CONFERENCIA —
 * com tentativas, custo e procedência gravados.
 *
 * Cada bloco exercita um cenário do dublê, ou seja, uma linha da tabela de
 * categorias de erro em docs/08 §8.1.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ProcessarDocumento } from '../../src/application/processar-documento.js';
import { ReceberDocumento } from '../../src/application/receber-documento.js';
import { GeradorUlid } from '../../src/infrastructure/gerador-ulid.js';
import { ArmazenamentoEmDisco } from '../../src/infrastructure/armazenamento/em-disco.js';
import { CatalogoDePrompts } from '../../src/infrastructure/extrator/catalogo-de-prompts.js';
import type { Cenario } from '../../src/infrastructure/extrator/cenarios.js';
import { ExtratorMock } from '../../src/infrastructure/extrator/mock.js';
import { criarClientePrisma } from '../../src/infrastructure/postgres/cliente.js';
import { PostgresDocumentoRepositorio } from '../../src/infrastructure/postgres/documento-repositorio.js';
import { PostgresFilaDeTrabalho } from '../../src/infrastructure/postgres/fila-de-trabalho.js';
import { PostgresProcessamentoRepositorio } from '../../src/infrastructure/postgres/processamento-repositorio.js';
import { RelogioDoSistema } from '../../src/infrastructure/relogio-do-sistema.js';
import type { TipoDocumento } from '../../src/domain/tipo-documento.js';
import { AuditoriaEmMemoria, RegistradorEmMemoria } from '../dubles/dubles.js';
import { jpegFicticio } from '../fixtures/arquivos-ficticios.js';

const prisma = criarClientePrisma(process.env.DATABASE_URL as string);
const catalogo = CatalogoDePrompts.carregar();
const repositorio = new PostgresDocumentoRepositorio(prisma);
const processamentoRepo = new PostgresProcessamentoRepositorio(prisma);
const fila = new PostgresFilaDeTrabalho(prisma, { leaseMs: 300_000 });
const relogio = new RelogioDoSistema();
const ids = new GeradorUlid();

let armazenamentoDir: string;
let armazenamento: ArmazenamentoEmDisco;
let registrador: RegistradorEmMemoria;
let auditoria: AuditoriaEmMemoria;

interface Montagem {
  readonly extrator: ExtratorMock;
  readonly processar: ProcessarDocumento;
}

function montar(cenario: Cenario, tipoForcado?: TipoDocumento): Montagem {
  const extrator = new ExtratorMock({
    cenario,
    catalogo,
    ...(tipoForcado ? { tipoForcado } : {}),
  });

  return {
    extrator,
    processar: new ProcessarDocumento({
      documentos: repositorio,
      processamento: processamentoRepo,
      armazenamento,
      extrator,
      fila,
      relogio,
      ids,
      registrador,
      auditoria,
      opcoes: { timeoutDaChamadaMs: 300 },
      // Jitter fixo: o backoff precisa ser previsível no teste.
      sortear: () => 0,
    }),
  };
}

/** Recebe um documento de verdade, com blob no disco, e devolve seu id. */
async function receberDocumento(semente = 1): Promise<string> {
  const receber = new ReceberDocumento({
    repositorio,
    armazenamento,
    relogio,
    ids,
    registrador,
    auditoria,
    tamanhoMaximoBytes: 1_000_000,
  });

  const resultado = await receber.executar({
    fluxo: Readable.from([jpegFicticio(2_000, semente)]),
    nomeOriginal: 'WhatsApp Image 2026-08-30 at 11.16.32.jpeg',
    canal: 'whatsapp',
    referenciaExterna: null,
    chaveIdempotencia: null,
    recebidoPor: 'atendimento',
    correlationId: `corr-${semente}`,
  });

  return resultado.documento.id;
}

async function reivindicar(worker = 'worker-teste') {
  const [tarefa] = await fila.reivindicar(worker, 1);
  if (tarefa === undefined) throw new Error('nenhuma tarefa na fila');
  return tarefa;
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "evento_auditoria", "item_conferencia", "extracao", ' +
      '"tentativa_processamento", "tarefa", "recebimento", "documento" CASCADE',
  );
  armazenamentoDir = await mkdtemp(join(tmpdir(), 'docint-proc-'));
  armazenamento = new ArmazenamentoEmDisco(armazenamentoDir);
  registrador = new RegistradorEmMemoria();
  auditoria = new AuditoriaEmMemoria();
});

afterEach(async () => {
  await rm(armazenamentoDir, { recursive: true, force: true });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('caminho feliz (CA1)', () => {
  it('leva o documento de RECEBIDO a PROCESSADO com extração vigente', async () => {
    const { processar } = montar('sucesso-rapido');
    const documentoId = await receberDocumento();

    await processar.executar(await reivindicar(), 'worker-teste');

    const documento = await prisma.documento.findUniqueOrThrow({ where: { id: documentoId } });
    expect(documento.estado).toBe('PROCESSADO');
    expect(documento.tipoDetectado).not.toBeNull();
    expect(documento.destinoRoteamento).toBe('AUTOMATICO');
    expect(documento.motivoRoteamento).toBeNull();
    expect(documento.nomeProposto).toMatch(/^\d{4}-\d{2}-\d{2}_[A-Z-]+_/);

    const extracao = await prisma.extracao.findFirstOrThrow({ where: { documentoId } });
    expect(extracao.vigente).toBe(true);
    expect(extracao.versao).toBe(1);
    expect(extracao.origem).toBe('IA');
  });

  it('grava as duas etapas como tentativas, com procedência completa (CA12)', async () => {
    const { processar } = montar('sucesso-rapido');
    const documentoId = await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    const tentativas = await prisma.tentativaProcessamento.findMany({
      where: { documentoId },
      orderBy: { numero: 'asc' },
    });

    expect(tentativas.map((t) => t.etapa)).toEqual(['CLASSIFICACAO', 'EXTRACAO']);

    for (const t of tentativas) {
      expect(t.estado).toBe('SUCESSO');
      expect(t.fornecedor).toBe('mock');
      expect(t.modeloSolicitado).toBeTruthy();
      expect(t.modeloReportado).toBeTruthy();
      expect(t.promptId).toBeTruthy();
      expect(t.promptHash).toMatch(/^[0-9a-f]{64}$/);
      expect(t.schemaVersao).toBe(1);
      // Custo registrado desde já: sem isso, a contabilidade só existiria
      // quando houvesse fornecedor real — ou seja, tarde demais.
      expect(t.custoEstimadoMicros).toBeGreaterThan(0n);
    }

    // Prompts diferentes por etapa: é o que limita o raio de dano quando um
    // prompt muda (ADR-005).
    expect(tentativas[0]?.promptId).not.toBe(tentativas[1]?.promptId);
  });

  it('conclui a tarefa', async () => {
    const { processar } = montar('sucesso-rapido');
    await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    expect((await prisma.tarefa.findFirstOrThrow()).estado).toBe('CONCLUIDA');
  });
});

describe('roteamento para conferência (CA3)', () => {
  it('confiança baixa manda para conferência, com motivo e item aberto', async () => {
    const { processar } = montar('baixa-confianca');
    const documentoId = await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    const documento = await prisma.documento.findUniqueOrThrow({ where: { id: documentoId } });
    expect(documento.estado).toBe('AGUARDANDO_CONFERENCIA');
    expect(documento.destinoRoteamento).toBe('CONFERENCIA');
    expect(documento.motivoRoteamento).toBe('CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR');

    const item = await prisma.itemConferencia.findFirstOrThrow({ where: { documentoId } });
    expect(item.estado).toBe('PENDENTE');
  });

  it('tipo desconhecido não gasta a etapa de extração (ADR-005)', async () => {
    const { processar, extrator } = montar('sucesso-rapido', 'DESCONHECIDO');
    const documentoId = await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    // Uma chamada só: a classificação. A extração cara foi cortada.
    expect(extrator.chamadas).toBe(1);

    const documento = await prisma.documento.findUniqueOrThrow({ where: { id: documentoId } });
    expect(documento.motivoRoteamento).toBe('TIPO_DESCONHECIDO');
    expect(await prisma.extracao.count({ where: { documentoId } })).toBe(0);
  });
});

describe('retry e falha (CA4, CA5, ADR-016)', () => {
  it('erro transitório reagenda em vez de falhar', async () => {
    const { processar } = montar('falha-transitoria');
    await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    const tarefa = await prisma.tarefa.findFirstOrThrow();
    expect(tarefa.estado).toBe('PENDENTE');
    // O backoff mora em visivel_em, não num sleep do worker.
    expect(tarefa.visivelEm.getTime()).toBeGreaterThan(Date.now());
  });

  it('sucede na terceira tentativa, com as três registradas', async () => {
    const { processar } = montar('falha-transitoria');
    const documentoId = await receberDocumento();

    for (let i = 0; i < 3; i += 1) {
      await prisma.tarefa.updateMany({ data: { visivelEm: new Date(Date.now() - 1_000) } });
      const tarefa = await fila.reivindicar('worker-teste', 1);
      if (tarefa[0] === undefined) break;
      await processar.executar(tarefa[0], 'worker-teste');
    }

    const documento = await prisma.documento.findUniqueOrThrow({ where: { id: documentoId } });
    expect(documento.estado).toBe('PROCESSADO');

    const comErro = await prisma.tentativaProcessamento.count({
      where: { documentoId, estado: 'ERRO' },
    });
    expect(comErro).toBe(2);
  });

  it('erro permanente esgota as tentativas e termina em FALHA_PERMANENTE', async () => {
    const { processar } = montar('falha-permanente');
    const documentoId = await receberDocumento();

    for (let i = 0; i < 4; i += 1) {
      await prisma.tarefa.updateMany({ data: { visivelEm: new Date(Date.now() - 1_000) } });
      const tarefa = await fila.reivindicar('worker-teste', 1);
      if (tarefa[0] === undefined) break;
      await processar.executar(tarefa[0], 'worker-teste');
    }

    const documento = await prisma.documento.findUniqueOrThrow({ where: { id: documentoId } });
    expect(documento.estado).toBe('FALHA_PERMANENTE');

    const tarefa = await prisma.tarefa.findFirstOrThrow();
    expect(tarefa.estado).toBe('FALHA');
    expect(tarefa.ultimoErroCategoria).toBe('INDISPONIVEL');
  });

  it('timeout aborta a chamada e registra a categoria (CA6)', async () => {
    const { processar } = montar('timeout');
    const documentoId = await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    const tentativa = await prisma.tentativaProcessamento.findFirstOrThrow({
      where: { documentoId },
    });
    expect(tentativa.estado).toBe('ERRO');
    expect(tentativa.erroCategoria).toBe('TIMEOUT');
  });

  it('recusa de conteúdo vai para conferência, sem retry', async () => {
    // Repetir gastaria dinheiro para receber a mesma recusa (R-22).
    const { processar } = montar('recusa');
    const documentoId = await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    const documento = await prisma.documento.findUniqueOrThrow({ where: { id: documentoId } });
    expect(documento.estado).toBe('AGUARDANDO_CONFERENCIA');
    expect(documento.motivoRoteamento).toBe('FALHA_DE_PROCESSAMENTO');
    expect((await prisma.tarefa.findFirstOrThrow()).estado).toBe('FALHA');
  });

  it('schema inválido também termina em conferência, e não em falha', async () => {
    // O documento provavelmente está bom: quem falhou fomos nós.
    const { processar } = montar('schema-invalido');
    const documentoId = await receberDocumento();

    for (let i = 0; i < 3; i += 1) {
      await prisma.tarefa.updateMany({ data: { visivelEm: new Date(Date.now() - 1_000) } });
      const tarefa = await fila.reivindicar('worker-teste', 1);
      if (tarefa[0] === undefined) break;
      await processar.executar(tarefa[0], 'worker-teste');
    }

    const documento = await prisma.documento.findUniqueOrThrow({ where: { id: documentoId } });
    expect(documento.estado).toBe('AGUARDANDO_CONFERENCIA');
  });
});

describe('guarda de idempotência (RF-M12, CA14)', () => {
  it('reprocessar a mesma combinação não chama o fornecedor de novo', async () => {
    const { processar, extrator } = montar('sucesso-rapido');
    await receberDocumento();

    await processar.executar(await reivindicar(), 'worker-teste');
    const chamadasDepoisDaPrimeira = extrator.chamadas;

    // Simula a reentrega por lease expirado: mesma tarefa, de novo.
    await prisma.tarefa.updateMany({
      data: { estado: 'PENDENTE', visivelEm: new Date(Date.now() - 1_000), reservadaPor: null },
    });
    await processar.executar(await reivindicar(), 'worker-teste');

    // Só a classificação roda de novo; a extração — a cara — é barrada.
    expect(extrator.chamadas).toBe(chamadasDepoisDaPrimeira + 1);
    expect(await prisma.extracao.count()).toBe(1);
  });
});

describe('privacidade no log (RF-M21)', () => {
  it('não registra valores extraídos, apenas nomes de campo', async () => {
    const { processar } = montar('baixa-confianca');
    await receberDocumento();
    await processar.executar(await reivindicar(), 'worker-teste');

    const log = registrador.tudoComoTexto();
    expect(log).not.toContain('FULANO DE TAL');
    expect(log).not.toContain('FULANA DE TAL');
    expect(log).not.toContain('WhatsApp Image');
  });
});
