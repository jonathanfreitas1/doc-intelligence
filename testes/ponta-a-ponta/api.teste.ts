/**
 * Ponta a ponta: servidor HTTP real, banco real, disco real.
 *
 * Sem `inject()` e sem dublês. O que se prova aqui é o que um `curl` faria —
 * incluindo os detalhes que só aparecem no transporte: código de status,
 * cabeçalho `Location`, formato do corpo de erro, e o `x-correlation-id`
 * voltando.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Configuracao } from '../../src/composition/configuracao.js';
import { montarAplicacao } from '../../src/composition/montar.js';
import { criarClientePrisma } from '../../src/infrastructure/postgres/cliente.js';
import { criarServidor } from '../../src/interfaces/http/servidor.js';
import {
  executavelFicticio,
  jpegFicticio,
  pdfFicticio,
} from '../fixtures/arquivos-ficticios.js';

/**
 * Tipos do contrato da API, declarados aqui de propósito.
 *
 * `Response.json()` devolve `unknown`, e o vitest nao faz checagem de tipos —
 * foi o `npm run typecheck` que pegou isso depois dos testes ja estarem
 * verdes. Alem de satisfazer o compilador, declarar as formas aqui faz o teste
 * documentar o contrato de docs/06: se a resposta mudar de forma, este arquivo
 * para de compilar.
 */
interface RespostaErro {
  erro: { codigo: string; mensagem: string; correlationId: string; detalhes?: Record<string, unknown> };
}

interface RespostaRecebimento {
  id: string;
  estado: string;
  duplicado: boolean;
  hashConteudo: string;
  recebidoEm: string;
  totalDeRecebimentos: number;
  consultarEm: string;
}

interface RespostaDocumento {
  id: string;
  estado: string;
  arquivo: { nomeOriginal: string; mimeType: string; tamanhoBytes: number; hashConteudo: string };
  classificacao: unknown;
  extracao: unknown;
  nomeProposto: unknown;
  roteamento: unknown;
  recebimentos: Array<{ canal: string; recebidoEm: string; foiDuplicata: boolean; referenciaExterna: string | null }>;
}

interface RespostaSaude {
  status: string;
  dependencias?: Record<string, string>;
}

async function corpoDe<T>(resposta: Response): Promise<T> {
  return (await resposta.json()) as T;
}

const CHAVE_SERVICO = 'chave-de-teste-servico';
const CHAVE_ADMIN = 'chave-de-teste-admin';

const prisma = criarClientePrisma(process.env.DATABASE_URL as string);

let servidor: FastifyInstance;
let base: string;
let armazenamento: string;

beforeAll(async () => {
  armazenamento = await mkdtemp(join(tmpdir(), 'docint-e2e-'));

  const configuracao: Configuracao = {
    porta: 0,
    nivelDeLog: 'error',
    logBonito: false,
    urlDoBanco: process.env.DATABASE_URL as string,
    consumidores: new Map([
      [CHAVE_SERVICO, { nome: 'atendimento', papel: 'servico' }],
      [CHAVE_ADMIN, { nome: 'operacao', papel: 'admin' }],
    ]),
    diretorioDeArmazenamento: armazenamento,
    tamanhoMaximoBytes: 20_000,
    workerId: 'worker-de-teste',
    leaseTarefaMs: 300_000,
    workerLote: 1,
    workerIntervaloOciosoMs: 1_000,
    workerRecuperacaoMs: 30_000,
  };

  const aplicacao = montarAplicacao(configuracao);
  servidor = await criarServidor({
    configuracao,
    registrador: aplicacao.registrador,
    receberDocumento: aplicacao.receberDocumento,
    consultarDocumento: aplicacao.consultarDocumento,
    verificarDependencias: aplicacao.verificarDependencias,
  });

  await servidor.listen({ port: 0, host: '127.0.0.1' });
  const endereco = servidor.server.address();
  if (endereco === null || typeof endereco === 'string') throw new Error('sem endereço');
  base = `http://127.0.0.1:${endereco.port}`;
});

afterAll(async () => {
  await servidor.close();
  await prisma.$disconnect();
  await rm(armazenamento, { recursive: true, force: true });
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "evento_auditoria", "item_conferencia", "extracao", ' +
      '"tentativa_processamento", "tarefa", "recebimento", "documento" CASCADE',
  );
});

async function enviar(
  conteudo: Buffer,
  opcoes: {
    nome?: string;
    tipo?: string;
    canal?: string;
    chave?: string | null;
    idempotencia?: string;
  } = {},
): Promise<Response> {
  const form = new FormData();
  // Campos antes do arquivo: depois dele só seriam legíveis após consumir o
  // fluxo, e o fluxo é consumido em streaming de propósito.
  if (opcoes.canal !== undefined) form.set('canal', opcoes.canal);
  form.set(
    'arquivo',
    new Blob([new Uint8Array(conteudo)], { type: opcoes.tipo ?? 'image/jpeg' }),
    opcoes.nome ?? 'WhatsApp Image 2026-08-30 at 11.16.32.jpeg',
  );

  const cabecalhos: Record<string, string> = {};
  const chave = opcoes.chave === undefined ? CHAVE_SERVICO : opcoes.chave;
  if (chave !== null) cabecalhos.Authorization = `Bearer ${chave}`;
  if (opcoes.idempotencia) cabecalhos['Idempotency-Key'] = opcoes.idempotencia;

  return fetch(`${base}/v1/documentos`, { method: 'POST', body: form, headers: cabecalhos });
}

function buscar(caminho: string, chave: string | null = CHAVE_SERVICO): Promise<Response> {
  return fetch(`${base}${caminho}`, {
    headers: chave === null ? {} : { Authorization: `Bearer ${chave}` },
  });
}

describe('autenticação (RF-M17, ADR-012)', () => {
  it('recusa requisição sem credencial', async () => {
    const resposta = await enviar(jpegFicticio(), { chave: null });
    expect(resposta.status).toBe(401);
    expect((await corpoDe<RespostaErro>(resposta)).erro.codigo).toBe('NAO_AUTENTICADO');
  });

  it('recusa credencial inválida', async () => {
    const resposta = await enviar(jpegFicticio(), { chave: 'chave-errada' });
    expect(resposta.status).toBe(401);
  });

  it('deixa as rotas de saúde abertas', async () => {
    expect((await buscar('/health', null)).status).toBe(200);
  });
});

describe('POST /v1/documentos (RF-M1)', () => {
  it('aceita um documento e responde 202 com Location', async () => {
    const resposta = await enviar(jpegFicticio(3_000), { canal: 'whatsapp' });

    expect(resposta.status).toBe(202);
    const corpo = await corpoDe<RespostaRecebimento>(resposta);
    expect(corpo.estado).toBe('RECEBIDO');
    expect(corpo.duplicado).toBe(false);
    expect(corpo.hashConteudo).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(resposta.headers.get('location')).toBe(`/v1/documentos/${corpo.id}`);
  });

  it('enfileira exatamente uma tarefa para o documento novo', async () => {
    await enviar(jpegFicticio(3_000));
    expect(await prisma.tarefa.count()).toBe(1);
  });

  it('aceita PDF, e não só imagem', async () => {
    const resposta = await enviar(pdfFicticio(3_000), {
      nome: 'scan0001.pdf',
      tipo: 'application/pdf',
    });
    expect(resposta.status).toBe(202);
  });
});

describe('deduplicação vista pelo cliente (RF-M3)', () => {
  it('reenvio responde 200 com duplicado, e não erro', async () => {
    // Reenviar é comportamento esperado, não exceção: devolver 409 obrigaria
    // todo cliente a tratar um caminho de erro para um caso normal.
    const conteudo = jpegFicticio(3_000);
    const primeiro = await enviar(conteudo);
    const segundo = await enviar(conteudo);

    expect(primeiro.status).toBe(202);
    expect(segundo.status).toBe(200);

    const corpoSegundo = await corpoDe<RespostaRecebimento>(segundo);
    expect(corpoSegundo.duplicado).toBe(true);
    expect(corpoSegundo.id).toBe((await corpoDe<RespostaRecebimento>(primeiro)).id);
    expect(corpoSegundo.totalDeRecebimentos).toBe(2);
  });

  it('três envios geram um documento e uma tarefa só', async () => {
    const conteudo = jpegFicticio(3_000);
    await enviar(conteudo, { canal: 'whatsapp' });
    await enviar(conteudo, { canal: 'email' });
    await enviar(conteudo, { canal: 'presencial' });

    expect(await prisma.documento.count()).toBe(1);
    expect(await prisma.recebimento.count()).toBe(3);
    expect(await prisma.tarefa.count()).toBe(1);
  });

  it('a mesma chave de idempotência não cria recebimento novo', async () => {
    await enviar(jpegFicticio(3_000), { idempotencia: 'req-001' });
    const repetido = await enviar(jpegFicticio(3_000), { idempotencia: 'req-001' });

    expect(repetido.status).toBe(200);
    expect(await prisma.recebimento.count()).toBe(1);
  });
});

describe('recusa de arquivo (RF-M2, CA7)', () => {
  it('recusa executável disfarçado de PDF com 415, sem persistir nada', async () => {
    const resposta = await enviar(executavelFicticio(), {
      nome: 'boleto.pdf',
      tipo: 'application/pdf',
    });

    expect(resposta.status).toBe(415);
    expect((await corpoDe<RespostaErro>(resposta)).erro.codigo).toBe('TIPO_ARQUIVO_NAO_SUPORTADO');
    expect(await prisma.documento.count()).toBe(0);
  });

  it('recusa arquivo acima do limite com 413', async () => {
    const resposta = await enviar(jpegFicticio(30_000));
    expect(resposta.status).toBe(413);
    expect(await prisma.documento.count()).toBe(0);
  });

  it('recusa arquivo vazio com 400', async () => {
    const resposta = await enviar(Buffer.alloc(0));
    expect(resposta.status).toBe(400);
    expect((await corpoDe<RespostaErro>(resposta)).erro.codigo).toBe('ARQUIVO_VAZIO');
  });

  it('recusa canal inexistente', async () => {
    const resposta = await enviar(jpegFicticio(2_000), { canal: 'pombo-correio' });
    expect(resposta.status).toBe(400);
    expect((await corpoDe<RespostaErro>(resposta)).erro.codigo).toBe('REQUISICAO_INVALIDA');
  });
});

describe('GET /v1/documentos/:id (RF-M14)', () => {
  it('devolve o estado e os recebimentos, sem o binário', async () => {
    const criado = await corpoDe<RespostaRecebimento>(await enviar(jpegFicticio(3_000), { canal: 'whatsapp' }));
    const resposta = await buscar(`/v1/documentos/${criado.id}`);

    expect(resposta.status).toBe(200);
    const corpo = await corpoDe<RespostaDocumento>(resposta);

    expect(corpo.id).toBe(criado.id);
    expect(corpo.estado).toBe('RECEBIDO');
    expect(corpo.arquivo.mimeType).toBe('image/jpeg');
    expect(corpo.recebimentos).toHaveLength(1);
    expect(corpo.recebimentos[0]?.canal).toBe('whatsapp');
    expect(JSON.stringify(corpo)).not.toContain('conteudo');
  });

  it('traz nulos, e não invenções, enquanto o processamento não aconteceu', async () => {
    const criado = await corpoDe<RespostaRecebimento>(await enviar(jpegFicticio(3_000)));
    const corpo = await corpoDe<RespostaDocumento>(await buscar(`/v1/documentos/${criado.id}`));

    expect(corpo.classificacao).toBeNull();
    expect(corpo.extracao).toBeNull();
    expect(corpo.nomeProposto).toBeNull();
    expect(corpo.roteamento).toBeNull();
  });

  it('devolve 404 com código estável para id inexistente', async () => {
    const resposta = await buscar('/v1/documentos/01JD-NAO-EXISTE');
    expect(resposta.status).toBe(404);
    expect((await corpoDe<RespostaErro>(resposta)).erro.codigo).toBe('DOCUMENTO_NAO_ENCONTRADO');
  });
});

describe('contrato transversal (RF-M18, RNF-53)', () => {
  it('todo erro traz correlationId no corpo e no cabeçalho', async () => {
    const resposta = await buscar('/v1/documentos/inexistente');
    const corpo = await corpoDe<RespostaErro>(resposta);

    expect(corpo.erro.correlationId).toBeTruthy();
    expect(resposta.headers.get('x-correlation-id')).toBe(corpo.erro.correlationId);
  });

  it('ecoa o correlationId enviado pelo cliente, em vez de inventar outro', async () => {
    const resposta = await fetch(`${base}/health`, {
      headers: { 'x-correlation-id': 'corr-do-cliente-123' },
    });
    expect(resposta.headers.get('x-correlation-id')).toBe('corr-do-cliente-123');
  });

  it('nunca vaza stack trace nem detalhe de banco', async () => {
    const texto = await (await buscar('/v1/documentos/inexistente')).text();
    expect(texto).not.toMatch(/at .*\.ts:|prisma|postgres|stack/i);
  });

  it('rota inexistente devolve o mesmo formato de erro', async () => {
    const resposta = await buscar('/v1/rota-que-nao-existe');
    expect(resposta.status).toBe(404);
    expect((await corpoDe<RespostaErro>(resposta)).erro.codigo).toBe('ROTA_NAO_ENCONTRADA');
  });
});

describe('saúde (RF-M22)', () => {
  it('/health responde sem tocar em dependência', async () => {
    expect(await (await buscar('/health', null)).json()).toEqual({ status: 'ok' });
  });

  it('/health/pronto verifica banco e armazenamento de verdade', async () => {
    const corpo = await corpoDe<RespostaSaude>(await buscar('/health/pronto', null));
    expect(corpo.status).toBe('pronto');
    expect(corpo.dependencias).toEqual({ banco: 'ok', armazenamento: 'ok' });
  });
});
