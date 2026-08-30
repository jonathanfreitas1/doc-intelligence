import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';

import type { ConsultarDocumento } from '../../application/consultar-documento.js';
import type { ListarDocumentos } from '../../application/listar-documentos.js';
import type { ObterArquivo } from '../../application/obter-arquivo.js';
import type { ReprocessarDocumento } from '../../application/reprocessar-documento.js';
import type { ReceberDocumento } from '../../application/receber-documento.js';
import type { Configuracao } from '../../composition/configuracao.js';
import type { Registrador } from '../../ports/registrador.js';
import { autenticar } from './autenticacao.js';
import { corpoDeErro, traduzirErro } from './erros-http.js';
import { rotasDeDocumentos } from './rotas/documentos.js';
import { rotasDeSaude } from './rotas/saude.js';
import type { VerificacaoDeDependencias } from './rotas/saude.js';
import './tipos.js';

export interface DependenciasDoServidor {
  readonly configuracao: Configuracao;
  readonly registrador: Registrador;
  readonly receberDocumento: ReceberDocumento;
  readonly consultarDocumento: ConsultarDocumento;
  readonly listarDocumentos: ListarDocumentos;
  readonly obterArquivo: ObterArquivo;
  readonly reprocessarDocumento: ReprocessarDocumento;
  readonly verificarDependencias: VerificacaoDeDependencias;
}

const ROTAS_ABERTAS = new Set(['/health', '/health/pronto']);

export async function criarServidor(deps: DependenciasDoServidor): Promise<FastifyInstance> {
  const { configuracao, registrador } = deps;

  // Logger do Fastify desligado: usamos a porta `Registrador`, que é onde a
  // regra de "nenhum dado pessoal em log" é garantida. Dois formatos de log
  // significariam dois lugares para vazar.
  const app = Fastify({ logger: false, bodyLimit: 1_024 * 1_024 });

  await app.register(multipart, {
    limits: {
      // Teto de segurança do transporte. O limite REAL é aplicado pelo
      // adaptador de armazenamento, que sabe distinguir "excedeu" de "quebrou"
      // e devolve a flag em vez de um erro genérico (RNF-19).
      fileSize: configuracao.tamanhoMaximoBytes * 2,
      files: 1,
      fields: 10,
    },
  });

  // ─── Correlação: nasce aqui e acompanha tudo (RNF-30) ─────────────────────
  app.addHook('onRequest', async (requisicao, resposta) => {
    const recebido = requisicao.headers['x-correlation-id'];
    requisicao.correlationId =
      typeof recebido === 'string' && recebido.length > 0 && recebido.length <= 128
        ? recebido
        : randomUUID();
    // SEM `await`: `reply.header()` devolve o próprio reply, e FastifyReply é
    // thenable (implementa `.then()` para permitir `await reply.send()`).
    // `await reply.header(...)` esperaria a resposta ser ENVIADA, dentro do
    // hook que roda antes do envio — trava a requisição para sempre.
    resposta.header('x-correlation-id', requisicao.correlationId);
  });

  // ─── Autenticação, exceto nas rotas de saúde ──────────────────────────────
  const verificarCredencial = autenticar(configuracao);
  app.addHook('onRequest', async (requisicao) => {
    if (ROTAS_ABERTAS.has(requisicao.url.split('?')[0] ?? '')) return;
    await verificarCredencial(requisicao);
  });

  // ─── Erro: formato único, sem stack trace, sempre com correlationId ───────
  app.setErrorHandler((erro, requisicao, resposta) => {
    // O plugin de multipart sinaliza estouro do teto de transporte com este
    // código; sem tratá-lo, viraria um 500 enganoso.
    const excedeuNoTransporte =
      (erro as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE';

    const traduzido = excedeuNoTransporte
      ? {
          status: 413,
          codigo: 'ARQUIVO_MUITO_GRANDE',
          mensagem: 'Arquivo acima do tamanho máximo permitido.',
          inesperado: false,
        }
      : traduzirErro(erro);

    registrador.registrar(
      traduzido.inesperado ? 'error' : 'warn',
      traduzido.inesperado ? 'http.erro_inesperado' : 'http.erro',
      {
        correlationId: requisicao.correlationId,
        metodo: requisicao.method,
        rota: requisicao.routeOptions.url ?? requisicao.url,
        status: traduzido.status,
        codigo: traduzido.codigo,
        // Só em erro inesperado, e só a mensagem — nunca a pilha para o cliente.
        detalhe: traduzido.inesperado ? String((erro as Error).message).slice(0, 300) : undefined,
      },
    );

    return resposta
      .status(traduzido.status)
      .send(corpoDeErro(traduzido, requisicao.correlationId));
  });

  app.setNotFoundHandler(async (requisicao, resposta) =>
    resposta.status(404).send(
      corpoDeErro(
        {
          status: 404,
          codigo: 'ROTA_NAO_ENCONTRADA',
          mensagem: 'Rota não encontrada.',
          inesperado: false,
        },
        requisicao.correlationId,
      ),
    ),
  );

  await rotasDeSaude(app, deps.verificarDependencias);
  await rotasDeDocumentos(app, {
    receberDocumento: deps.receberDocumento,
    consultarDocumento: deps.consultarDocumento,
    listarDocumentos: deps.listarDocumentos,
    obterArquivo: deps.obterArquivo,
    reprocessarDocumento: deps.reprocessarDocumento,
  });

  return app;
}
