/**
 * Tradução entre as linhas do banco e as entidades de domínio.
 *
 * Existe para que o schema do Prisma não seja o modelo de negócio. É o custo
 * assumido em ADR-003: um mapeamento a escrever, em troca de o domínio não
 * herdar as decisões do ORM — `BigInt` para tamanho, `Decimal`, nomes de
 * coluna, tipos gerados.
 */

import type { Documento as LinhaDocumento, Recebimento as LinhaRecebimento } from '@prisma/client';

import type { Canal, Documento, Recebimento } from '../../domain/documento.js';

export function paraDominio(linha: LinhaDocumento): Documento {
  return {
    id: linha.id,
    hashConteudo: linha.hashConteudo,
    nomeOriginal: linha.nomeOriginal,
    mimeType: linha.mimeType,
    // BigInt existe porque a coluna é bigint; o domínio não precisa saber
    // disso, e 25 MB cabem folgadamente em Number.
    tamanhoBytes: Number(linha.tamanhoBytes),
    chaveArmazenamento: linha.chaveArmazenamento,
    estado: linha.estado,
    tipoDetectado: linha.tipoDetectado,
    confiancaClassificacao: linha.confiancaClassificacao,
    confiancaMinimaCampos: linha.confiancaMinimaCampos,
    nomeProposto: linha.nomeProposto,
    destinoRoteamento: linha.destinoRoteamento,
    motivoRoteamento: linha.motivoRoteamento,
    prioridade: linha.prioridade,
    versao: linha.versao,
    criadoEm: linha.criadoEm,
    atualizadoEm: linha.atualizadoEm,
  };
}

export function paraDominioRecebimento(linha: LinhaRecebimento): Recebimento {
  return {
    id: linha.id,
    documentoId: linha.documentoId,
    canal: linha.canal as Canal,
    referenciaExterna: linha.referenciaExterna,
    chaveIdempotencia: linha.chaveIdempotencia,
    nomeArquivoEnviado: linha.nomeArquivoEnviado,
    foiDuplicata: linha.foiDuplicata,
    recebidoPor: linha.recebidoPor,
    recebidoEm: linha.recebidoEm,
  };
}
