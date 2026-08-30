import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { ConsultarDocumento } from '../../../application/consultar-documento.js';
import { CursorInvalido, LIMITE_MAXIMO } from '../../../application/listar-documentos.js';
import type { ListarDocumentos } from '../../../application/listar-documentos.js';
import type { ObterArquivo } from '../../../application/obter-arquivo.js';
import type { ReceberDocumento } from '../../../application/receber-documento.js';
import type { ReprocessarDocumento } from '../../../application/reprocessar-documento.js';
import { CANAIS } from '../../../domain/documento.js';
import { ESTADOS } from '../../../domain/estado.js';
import { TIPOS_CONHECIDOS } from '../../../domain/tipo-documento.js';
import { apresentarDocumento, apresentarDocumentoResumido, apresentarRecebimento } from '../apresentadores.js';
import { ErroDeRequisicao } from '../erros-http.js';

const canalEsquema = z.enum(CANAIS).default('api');
const textoCurto = z.string().max(200).nullable().default(null);

/** Aceita `?estado=A&estado=B` e `?estado=A,B`, que é como clientes de fato usam. */
function comoLista(valor: unknown): string[] {
  if (valor === undefined || valor === null) return [];
  const bruto = Array.isArray(valor) ? valor : [valor];
  return bruto.flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter((v) => v !== '');
}

const consultaDeListagem = z.object({
  estado: z.preprocess(comoLista, z.array(z.enum(ESTADOS)).default([])),
  tipo: z.preprocess(comoLista, z.array(z.enum([...TIPOS_CONHECIDOS, 'DESCONHECIDO'])).default([])),
  destino: z.enum(['AUTOMATICO', 'CONFERENCIA']).optional(),
  de: z.coerce.date().optional(),
  ate: z.coerce.date().optional(),
  limite: z.coerce.number().int().min(1).max(LIMITE_MAXIMO).optional(),
  cursor: z.string().optional(),
});

interface Dependencias {
  readonly receberDocumento: ReceberDocumento;
  readonly consultarDocumento: ConsultarDocumento;
  readonly listarDocumentos: ListarDocumentos;
  readonly obterArquivo: ObterArquivo;
  readonly reprocessarDocumento: ReprocessarDocumento;
}

/** Extrai um campo de texto do multipart, ignorando partes de arquivo. */
function campoDeTexto(campos: Record<string, unknown> | undefined, nome: string): string | null {
  const campo = campos?.[nome] as { value?: unknown; type?: string } | undefined;
  if (campo === undefined || campo.type === 'file') return null;
  return typeof campo.value === 'string' && campo.value !== '' ? campo.value : null;
}

export async function rotasDeDocumentos(app: FastifyInstance, deps: Dependencias): Promise<void> {
  /**
   * POST /v1/documentos — RF-M1.
   *
   * Responde 202 e não 200/201: o recurso existe (está durável), mas o
   * processamento não terminou. Duplicata responde 200, e não 409, porque
   * reenviar é comportamento esperado e não erro (docs/06).
   */
  app.post('/v1/documentos', async (requisicao, resposta) => {
    const parte = await requisicao.file();

    if (parte === undefined) {
      throw new ErroDeRequisicao(
        400,
        'ARQUIVO_AUSENTE',
        'Envie o arquivo na parte "arquivo" de um corpo multipart/form-data.',
      );
    }

    // Os campos de texto precisam vir ANTES do arquivo no corpo multipart —
    // depois dele, só seriam legíveis após consumir o fluxo, e o fluxo é
    // consumido em streaming justamente para não passar pela memória.
    const canal = canalEsquema.safeParse(campoDeTexto(parte.fields, 'canal') ?? undefined);
    if (!canal.success) {
      throw new ErroDeRequisicao(400, 'REQUISICAO_INVALIDA', `Canal inválido. Use: ${CANAIS.join(', ')}.`);
    }

    const referencia = textoCurto.safeParse(campoDeTexto(parte.fields, 'referenciaExterna'));
    if (!referencia.success) {
      throw new ErroDeRequisicao(400, 'REQUISICAO_INVALIDA', 'referenciaExterna acima do tamanho permitido.');
    }

    const chaveIdempotencia = requisicao.headers['idempotency-key'];

    const resultado = await deps.receberDocumento.executar({
      fluxo: parte.file,
      nomeOriginal: parte.filename,
      canal: canal.data,
      referenciaExterna: referencia.data,
      chaveIdempotencia: typeof chaveIdempotencia === 'string' ? chaveIdempotencia : null,
      recebidoPor: requisicao.consumidor?.nome ?? 'desconhecido',
      correlationId: requisicao.correlationId,
    });

    // Sem `await`: FastifyReply é thenable, e aguardar `header()` esperaria o
    // envio da resposta que ainda não aconteceu.
    if (!resultado.duplicado) {
      resposta.header('Location', `/v1/documentos/${resultado.documento.id}`);
    }

    return resposta.status(resultado.duplicado ? 200 : 202).send(apresentarRecebimento(resultado));
  });

  /** GET /v1/documentos — RF-M15. Paginação por cursor, nunca por offset. */
  app.get('/v1/documentos', async (requisicao) => {
    const consulta = consultaDeListagem.safeParse(requisicao.query);
    if (!consulta.success) {
      throw new ErroDeRequisicao(400, 'REQUISICAO_INVALIDA', 'Parâmetros de listagem inválidos.', {
        problemas: consulta.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }

    const q = consulta.data;

    try {
      const resultado = await deps.listarDocumentos.executar({
        estados: q.estado,
        tipos: q.tipo,
        destino: q.destino ?? null,
        de: q.de ?? null,
        ate: q.ate ?? null,
        ...(q.limite !== undefined ? { limite: q.limite } : {}),
        cursor: q.cursor ?? null,
      });

      return {
        // Resumido de propósito: campos extraídos não vêm na listagem, para que
        // ela não vire exportação em massa de dado pessoal (docs/06, regra 3).
        itens: resultado.itens.map(apresentarDocumentoResumido),
        proximoCursor: resultado.proximoCursor,
        temMais: resultado.temMais,
      };
    } catch (erro) {
      if (erro instanceof CursorInvalido) {
        throw new ErroDeRequisicao(400, 'CURSOR_INVALIDO', erro.message);
      }
      throw erro;
    }
  });

  /** GET /v1/documentos/:id — RF-M14. É o endpoint de polling. */
  app.get<{ Params: { id: string } }>('/v1/documentos/:id', async (requisicao) => {
    const visao = await deps.consultarDocumento.executar(requisicao.params.id);
    return apresentarDocumento(visao);
  });

  /** GET /v1/documentos/:id/arquivo — RF-M16. */
  app.get<{ Params: { id: string } }>(
    '/v1/documentos/:id/arquivo',
    async (requisicao, resposta) => {
      const entrega = await deps.obterArquivo.executar(requisicao.params.id, {
        correlationId: requisicao.correlationId,
        consumidor: requisicao.consumidor?.nome ?? 'desconhecido',
      });

      resposta.header('Content-Type', entrega.documento.mimeType);
      resposta.header('ETag', `"${entrega.documento.hashConteudo}"`);
      // Aspas escapadas: o nome proposto é ASCII por construção (ADR-009), mas
      // o original vem do usuário e pode conter qualquer coisa.
      resposta.header(
        'Content-Disposition',
        `attachment; filename="${entrega.nomeSugerido.replaceAll('"', '')}"`,
      );

      return resposta.send(entrega.fluxo);
    },
  );

  /** POST /v1/documentos/:id/reprocessar — RF-M13. */
  app.post<{ Params: { id: string }; Body: { motivo?: string } }>(
    '/v1/documentos/:id/reprocessar',
    async (requisicao, resposta) => {
      const motivo = z.string().max(500).optional().safeParse(requisicao.body?.motivo);
      if (!motivo.success) {
        throw new ErroDeRequisicao(400, 'REQUISICAO_INVALIDA', 'Motivo acima do tamanho permitido.');
      }

      const resultado = await deps.reprocessarDocumento.executar({
        documentoId: requisicao.params.id,
        motivo: motivo.data ?? null,
        solicitadoPor: requisicao.consumidor?.nome ?? 'desconhecido',
        correlationId: requisicao.correlationId,
      });

      return resposta.status(202).send({
        id: resultado.documento.id,
        estado: resultado.documento.estado,
        tarefaId: resultado.tarefaId,
      });
    },
  );
}
