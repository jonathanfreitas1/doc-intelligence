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
import type { Extracao } from '../domain/extracao.js';
import type { DocumentoRepositorio } from '../ports/documento-repositorio.js';
import type { ProcessamentoRepositorio } from '../ports/processamento-repositorio.js';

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
  /** Só a vigente. O histórico é auditoria e tem endpoint próprio (RF-E). */
  readonly extracao: Extracao | null;
}

export class ConsultarDocumento {
  readonly #repositorio: DocumentoRepositorio;
  readonly #processamento: ProcessamentoRepositorio;

  constructor(deps: {
    repositorio: DocumentoRepositorio;
    processamento: ProcessamentoRepositorio;
  }) {
    this.#repositorio = deps.repositorio;
    this.#processamento = deps.processamento;
  }

  async executar(id: string): Promise<VisaoDoDocumento> {
    const documento = await this.#repositorio.buscarPorId(id);
    if (documento === null) throw new DocumentoNaoEncontrado(id);

    const [recebimentos, extracao] = await Promise.all([
      this.#repositorio.listarRecebimentos(id),
      this.#processamento.extracaoVigente(id),
    ]);

    return { documento, recebimentos, extracao };
  }
}
