/**
 * Tradução das entidades de domínio para o corpo das respostas (docs/06).
 *
 * Fica na borda, e não nos casos de uso, para que o formato da API possa
 * evoluir — ou ganhar uma v2 — sem tocar em regra de negócio.
 */

import type { VisaoDoDocumento } from '../../application/consultar-documento.js';
import type { ResultadoDeRecebimento } from '../../application/receber-documento.js';

export function apresentarRecebimento(resultado: ResultadoDeRecebimento): Record<string, unknown> {
  const { documento, duplicado, totalDeRecebimentos } = resultado;
  return {
    id: documento.id,
    estado: documento.estado,
    duplicado,
    hashConteudo: `sha256:${documento.hashConteudo}`,
    recebidoEm: documento.criadoEm.toISOString(),
    totalDeRecebimentos,
    consultarEm: `/v1/documentos/${documento.id}`,
  };
}

export function apresentarDocumento(visao: VisaoDoDocumento): Record<string, unknown> {
  const { documento, recebimentos } = visao;

  return {
    id: documento.id,
    estado: documento.estado,

    arquivo: {
      nomeOriginal: documento.nomeOriginal,
      mimeType: documento.mimeType,
      tamanhoBytes: documento.tamanhoBytes,
      hashConteudo: `sha256:${documento.hashConteudo}`,
    },

    // Nulos até o processamento acontecer. Um documento em RECEBIDO que
    // trouxesse tipo ou confiança estaria mentindo sobre o próprio estado.
    classificacao:
      documento.tipoDetectado === null
        ? null
        : { tipo: documento.tipoDetectado, confianca: documento.confiancaClassificacao },

    extracao: null,
    nomeProposto: documento.nomeProposto,

    roteamento:
      documento.destinoRoteamento === null
        ? null
        : { destino: documento.destinoRoteamento, motivo: documento.motivoRoteamento },

    recebimentos: recebimentos.map((r) => ({
      canal: r.canal,
      recebidoEm: r.recebidoEm.toISOString(),
      foiDuplicata: r.foiDuplicata,
      referenciaExterna: r.referenciaExterna,
    })),

    criadoEm: documento.criadoEm.toISOString(),
    atualizadoEm: documento.atualizadoEm.toISOString(),
  };
}
