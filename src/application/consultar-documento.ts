/**
 * Caso de uso: consultar um documento (RF-M14).
 *
 * É o endpoint de polling — o cliente chama repetidamente até o estado sair de
 * RECEBIDO. Por isso devolve o documento e seus recebimentos, e não o binário.
 *
 * Não monta JSON: devolve entidades, e quem traduz para o formato da API é a
 * borda HTTP. Assim o caso de uso serve igualmente a um worker, a um script de
 * operação ou a um futuro webhook.
 */

import type { Documento, Recebimento } from '../domain/documento.js';
import type { DocumentoRepositorio } from '../ports/documento-repositorio.js';

export class DocumentoNaoEncontrado extends Error {
  readonly idProcurado: string;

  constructor(id: string) {
    super(`Documento não encontrado: ${id}`);
    this.name = 'DocumentoNaoEncontrado';
    this.idProcurado = id;
  }
}

export interface VisaoDoDocumento {
  readonly documento: Documento;
  readonly recebimentos: readonly Recebimento[];
}

export class ConsultarDocumento {
  readonly #repositorio: DocumentoRepositorio;

  constructor(deps: { repositorio: DocumentoRepositorio }) {
    this.#repositorio = deps.repositorio;
  }

  async executar(id: string): Promise<VisaoDoDocumento> {
    const documento = await this.#repositorio.buscarPorId(id);
    if (documento === null) throw new DocumentoNaoEncontrado(id);

    const recebimentos = await this.#repositorio.listarRecebimentos(id);
    return { documento, recebimentos };
  }
}
