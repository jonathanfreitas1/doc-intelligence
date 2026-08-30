/**
 * Caso de uso: obter o arquivo original (RF-M16).
 *
 * É o único endpoint que expõe o documento inteiro. Em produção ele precisa de
 * registro permanente de acesso (RNF-23, P4 em docs/12) — para dado sensível,
 * saber quem acessou costuma importar mais que impedir o acesso. No MVP existe
 * apenas o evento de log, e essa lacuna está registrada, não escondida.
 */

import type { Readable } from 'node:stream';

import type { Documento } from '../domain/documento.js';
import type { ArmazenamentoDeArquivos } from '../ports/armazenamento-de-arquivos.js';
import type { DocumentoRepositorio } from '../ports/documento-repositorio.js';
import type { Registrador } from '../ports/registrador.js';
import type { RegistroDeAuditoria } from '../ports/registro-de-auditoria.js';
import type { GeradorDeId } from '../ports/gerador-de-id.js';
import type { Relogio } from '../ports/relogio.js';
import { DocumentoNaoEncontrado } from './consultar-documento.js';

/** O registro existe, mas o binário não. Distinto de "não encontrado". */
export class ArquivoIndisponivel extends Error {
  constructor(documentoId: string) {
    super(`O arquivo do documento ${documentoId} não está disponível no armazenamento.`);
    this.name = 'ArquivoIndisponivel';
  }
}

export interface ArquivoParaEntrega {
  readonly documento: Documento;
  readonly fluxo: Readable;
  /** O nome proposto quando já existe; o original enquanto não há. */
  readonly nomeSugerido: string;
}

export class ObterArquivo {
  readonly #repositorio: DocumentoRepositorio;
  readonly #armazenamento: ArmazenamentoDeArquivos;
  readonly #registrador: Registrador;
  readonly #auditoria: RegistroDeAuditoria;
  readonly #ids: GeradorDeId;
  readonly #relogio: Relogio;

  constructor(deps: {
    repositorio: DocumentoRepositorio;
    armazenamento: ArmazenamentoDeArquivos;
    registrador: Registrador;
    auditoria: RegistroDeAuditoria;
    ids: GeradorDeId;
    relogio: Relogio;
  }) {
    this.#repositorio = deps.repositorio;
    this.#armazenamento = deps.armazenamento;
    this.#registrador = deps.registrador;
    this.#auditoria = deps.auditoria;
    this.#ids = deps.ids;
    this.#relogio = deps.relogio;
  }

  async executar(
    id: string,
    contexto: { correlationId: string; consumidor: string },
  ): Promise<ArquivoParaEntrega> {
    const documento = await this.#repositorio.buscarPorId(id);
    if (documento === null) throw new DocumentoNaoEncontrado(id);

    if (!(await this.#armazenamento.existe(documento.chaveArmazenamento))) {
      throw new ArquivoIndisponivel(id);
    }

    // Nível `info`, e não `debug`: é o evento que vira registro permanente de
    // acesso quando o controle P4 entrar.
    this.#registrador.registrar('info', 'documento.arquivo_baixado', {
      correlationId: contexto.correlationId,
      documentoId: documento.id,
      consumidor: contexto.consumidor,
    });

    // Quem acessou o documento inteiro fica registrado de forma permanente.
    // Para dado sensivel, isso costuma importar mais que impedir o acesso.
    await this.#auditoria.registrar({
      id: this.#ids.gerar(),
      entidade: 'documento',
      entidadeId: documento.id,
      acao: 'ARQUIVO_ACESSADO',
      ator: contexto.consumidor,
      atorTipo: 'API_KEY',
      correlationId: contexto.correlationId,
      ocorridoEm: this.#relogio.agora(),
    });

    return {
      documento,
      fluxo: await this.#armazenamento.ler(documento.chaveArmazenamento),
      nomeSugerido: documento.nomeProposto ?? documento.nomeOriginal,
    };
  }
}
