/**
 * CA11 — nenhum dado pessoal no log.
 *
 * A regra de RNF-24 é fácil de escrever e fácil de quebrar: basta alguém
 * despejar um objeto inteiro numa depuração e o commit passar na revisão. As
 * duas primeiras camadas de defesa (lista de permissão na porta `Registrador`
 * e redação por chave no Pino) ajudam, mas a que realmente sustenta a regra é
 * este teste.
 *
 * O método: valores-sentinela únicos atravessam o fluxo COMPLETO — recebimento,
 * processamento, consulta, download e reprocessamento — e no fim o log inteiro
 * é varrido. Se qualquer sentinela aparecer, o teste falha.
 *
 * O contraste importa tanto quanto a regra: a AUDITORIA pode conter dado
 * pessoal, porque é dado de negócio e essa é a finalidade dela (docs/11 §11.1).
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { ObterArquivo } from '../../src/application/obter-arquivo.js';
import { ProcessarDocumento } from '../../src/application/processar-documento.js';
import { ReceberDocumento } from '../../src/application/receber-documento.js';
import { ReprocessarDocumento } from '../../src/application/reprocessar-documento.js';
import { ArmazenamentoEmDisco } from '../../src/infrastructure/armazenamento/em-disco.js';
import { CatalogoDePrompts } from '../../src/infrastructure/extrator/catalogo-de-prompts.js';
import { ExtratorMock } from '../../src/infrastructure/extrator/mock.js';
import { GeradorUlid } from '../../src/infrastructure/gerador-ulid.js';
import { criarClientePrisma } from '../../src/infrastructure/postgres/cliente.js';
import { PostgresDocumentoRepositorio } from '../../src/infrastructure/postgres/documento-repositorio.js';
import { PostgresFilaDeTrabalho } from '../../src/infrastructure/postgres/fila-de-trabalho.js';
import { PostgresProcessamentoRepositorio } from '../../src/infrastructure/postgres/processamento-repositorio.js';
import { RelogioDoSistema } from '../../src/infrastructure/relogio-do-sistema.js';
import { AuditoriaEmMemoria, RegistradorEmMemoria } from '../dubles/dubles.js';
import { jpegFicticio } from '../fixtures/arquivos-ficticios.js';

/**
 * Sentinelas. São strings improváveis de aparecer por acaso, e cada uma
 * representa uma categoria diferente de dado que NÃO pode vazar.
 */
const SENTINELAS = {
  nomeDeArquivo: 'RG-de-MARIA-SENTINELA-DA-SILVA-frente-e-verso.jpeg',
  trechoDoNome: 'MARIA-SENTINELA',
  referenciaExterna: 'PROCESSO-SENTINELA-0001234-56',
  /** O que o dublê devolve como valor extraído. */
  valorExtraido: 'FULANO DE TAL (FICTICIO)',
} as const;

const prisma = criarClientePrisma(process.env.DATABASE_URL as string);
const catalogo = CatalogoDePrompts.carregar();
const repositorio = new PostgresDocumentoRepositorio(prisma);
const processamentoRepo = new PostgresProcessamentoRepositorio(prisma);
const fila = new PostgresFilaDeTrabalho(prisma, { leaseMs: 300_000 });
const relogio = new RelogioDoSistema();
const ids = new GeradorUlid();

let dir: string;
let armazenamento: ArmazenamentoEmDisco;
let registrador: RegistradorEmMemoria;
let auditoria: AuditoriaEmMemoria;
let documentoId: string;
let hashCompleto: string;

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "evento_auditoria", "item_conferencia", "extracao", ' +
      '"tentativa_processamento", "tarefa", "recebimento", "documento" CASCADE',
  );

  dir = await mkdtemp(join(tmpdir(), 'docint-priv-'));
  armazenamento = new ArmazenamentoEmDisco(dir);
  registrador = new RegistradorEmMemoria();
  auditoria = new AuditoriaEmMemoria();

  const extrator = new ExtratorMock({ cenario: 'sucesso-rapido', catalogo });

  // ─── o fluxo COMPLETO, com as sentinelas atravessando tudo ────────────────

  const receber = new ReceberDocumento({
    repositorio,
    armazenamento,
    relogio,
    ids,
    registrador,
    auditoria,
    tamanhoMaximoBytes: 1_000_000,
  });

  const recebido = await receber.executar({
    fluxo: Readable.from([jpegFicticio(3_000)]),
    nomeOriginal: SENTINELAS.nomeDeArquivo,
    canal: 'whatsapp',
    referenciaExterna: SENTINELAS.referenciaExterna,
    chaveIdempotencia: null,
    recebidoPor: 'atendimento',
    correlationId: 'corr-privacidade',
  });

  documentoId = recebido.documento.id;
  hashCompleto = recebido.documento.hashConteudo;

  const processar = new ProcessarDocumento({
    documentos: repositorio,
    processamento: processamentoRepo,
    armazenamento,
    extrator,
    fila,
    relogio,
    ids,
    registrador,
    auditoria,
    opcoes: { timeoutDaChamadaMs: 5_000 },
  });

  const [tarefa] = await fila.reivindicar('worker-privacidade', 1);
  await processar.executar(tarefa!, 'worker-privacidade');

  await new ObterArquivo({ repositorio, armazenamento, registrador, auditoria, ids, relogio })
    .executar(documentoId, { correlationId: 'corr-privacidade', consumidor: 'atendimento' });

  await new ReprocessarDocumento({ repositorio, fila, relogio, ids, registrador, auditoria })
    .executar({
      documentoId,
      motivo: 'verificação de privacidade',
      solicitadoPor: 'operacao',
      correlationId: 'corr-privacidade',
    });
});

afterAll(async () => {
  await prisma.$disconnect();
  await rm(dir, { recursive: true, force: true });
});

describe('CA11 — nenhum dado pessoal no log', () => {
  it('o fluxo completo produziu log suficiente para investigar', async () => {
    // Guarda contra o falso positivo mais óbvio: um teste de vazamento passa
    // trivialmente se nada foi logado.
    expect(registrador.eventos.length).toBeGreaterThan(5);
    expect(registrador.nomes()).toContain('documento.recebido');
    expect(registrador.nomes()).toContain('processamento.concluido');
    expect(registrador.nomes()).toContain('documento.arquivo_baixado');
  });

  it('o nome do arquivo enviado nunca aparece', () => {
    // Nomes de arquivo contêm o nome da pessoa mais vezes do que se imagina:
    // "rg-de-maria-da-silva.jpeg" é dado pessoal num campo que ninguém trata
    // como tal (F-10).
    const log = registrador.tudoComoTexto();
    expect(log).not.toContain(SENTINELAS.nomeDeArquivo);
    expect(log).not.toContain(SENTINELAS.trechoDoNome);
  });

  it('os valores extraídos nunca aparecem', () => {
    const log = registrador.tudoComoTexto();
    expect(log).not.toContain(SENTINELAS.valorExtraido);
    expect(log).not.toContain('FULANA DE TAL');
  });

  it('a referência externa do sistema de origem nunca aparece', () => {
    expect(registrador.tudoComoTexto()).not.toContain(SENTINELAS.referenciaExterna);
  });

  it('o hash completo nunca aparece — apenas o prefixo de 12 caracteres', () => {
    const log = registrador.tudoComoTexto();
    expect(log).not.toContain(hashCompleto);
    // O prefixo basta para correlacionar numa investigação e não reconstrói nada.
    expect(log).toContain(hashCompleto.slice(0, 12));
  });

  it('nenhum evento carrega objeto aninhado onde dado pessoal caberia', () => {
    // A porta `Registrador` só aceita escalares; este teste garante que ninguém
    // contornou o tipo com um cast.
    for (const evento of registrador.eventos) {
      for (const [chave, valor] of Object.entries(evento.dados)) {
        const ehEscalarOuListaDeTexto =
          valor === null ||
          valor === undefined ||
          ['string', 'number', 'boolean'].includes(typeof valor) ||
          (Array.isArray(valor) && valor.every((v) => typeof v === 'string'));

        expect(
          ehEscalarOuListaDeTexto,
          `evento ${evento.evento} carrega objeto em "${chave}"`,
        ).toBe(true);
      }
    }
  });

  it('campos em dúvida são registrados por NOME, nunca por valor', () => {
    const roteamento = registrador.eventos.find((e) => e.evento === 'processamento.concluido');
    const campos = roteamento?.dados.camposEmDuvida;

    if (Array.isArray(campos)) {
      for (const campo of campos) {
        expect(campo).not.toContain('FICTICIO');
      }
    }
  });
});

describe('o contraste: a auditoria PODE conter dado de negócio', () => {
  it('registra as ações do fluxo com ator e motivo', async () => {
    // Auditoria é permanente, fica no banco e é a finalidade dela conter o que
    // aconteceu — inclusive o motivo de um reprocessamento, que sem registro
    // vira um mistério em três meses.
    expect(auditoria.acoes()).toContain('DOCUMENTO_RECEBIDO');
    expect(auditoria.acoes()).toContain('PROCESSAMENTO_CONCLUIDO');
    expect(auditoria.acoes()).toContain('ARQUIVO_ACESSADO');
    expect(auditoria.acoes()).toContain('REPROCESSAMENTO_SOLICITADO');

    const reprocessamento = auditoria.eventos.find(
      (e) => e.acao === 'REPROCESSAMENTO_SOLICITADO',
    );
    expect(reprocessamento?.motivo).toBe('verificação de privacidade');
    expect(reprocessamento?.ator).toBe('operacao');
  });

  it('grava de verdade no banco, e não só em memória', async () => {
    // O dublê acima captura; este teste confirma que o adaptador real persiste.
    const auditoriaReal = new (
      await import('../../src/infrastructure/postgres/registro-de-auditoria.js')
    ).PostgresRegistroDeAuditoria(prisma, registrador);

    await auditoriaReal.registrar({
      id: ids.gerar(),
      entidade: 'documento',
      entidadeId: documentoId,
      acao: 'EXTRACAO_CORRIGIDA',
      ator: 'conferente-ficticio',
      atorTipo: 'USUARIO',
      dadosAntes: { cpf: '00000000000' },
      dadosDepois: { cpf: '11111111111' },
      motivo: 'teste',
      correlationId: 'corr-privacidade',
      ocorridoEm: new Date(),
    });

    const linha = await prisma.eventoAuditoria.findFirstOrThrow({
      where: { acao: 'EXTRACAO_CORRIGIDA' },
    });
    expect(linha.ator).toBe('conferente-ficticio');
    expect(linha.dadosDepois).toEqual({ cpf: '11111111111' });
  });
});
