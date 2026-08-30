import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { ConsultarDocumento } from '../../../application/consultar-documento.js';
import type { ReceberDocumento } from '../../../application/receber-documento.js';
import { CANAIS } from '../../../domain/documento.js';
import { apresentarDocumento, apresentarRecebimento } from '../apresentadores.js';
import { ErroDeRequisicao } from '../erros-http.js';

const canalEsquema = z.enum(CANAIS).default('api');
const textoCurto = z.string().max(200).nullable().default(null);

interface Dependencias {
  readonly receberDocumento: ReceberDocumento;
  readonly consultarDocumento: ConsultarDocumento;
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

  /** GET /v1/documentos/:id — RF-M14. É o endpoint de polling. */
  app.get<{ Params: { id: string } }>('/v1/documentos/:id', async (requisicao) => {
    const visao = await deps.consultarDocumento.executar(requisicao.params.id);
    return apresentarDocumento(visao);
  });
}
