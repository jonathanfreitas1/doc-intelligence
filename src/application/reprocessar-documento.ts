/**
 * Caso de uso: reprocessar um documento (RF-M13).
 *
 * É a exceção intencional à guarda de idempotência (RNF-43): aqui o objetivo é
 * justamente pagar de novo por um resultado novo — depois de corrigir um prompt
 * ruim, de trocar a versão do modelo, ou para recuperar uma falha permanente.
 *
 * A extração anterior é preservada; a nova entra como versão e vira vigente
 * (ADR-008). É o que permite comparar depois o que a IA disse em cada versão do
 * prompt.
 */

import { podeReprocessar } from '../domain/estado.js';
import type { Documento } from '../domain/documento.js';
import type { DocumentoRepositorio } from '../ports/documento-repositorio.js';
import type { FilaDeTrabalho } from '../ports/fila-de-trabalho.js';
import type { GeradorDeId } from '../ports/gerador-de-id.js';
import type { Registrador } from '../ports/registrador.js';
import type { RegistroDeAuditoria } from '../ports/registro-de-auditoria.js';
import type { Relogio } from '../ports/relogio.js';
import { DocumentoNaoEncontrado } from './consultar-documento.js';

export class ReprocessamentoInvalido extends Error {
  readonly estadoAtual: string;

  constructor(estadoAtual: string) {
    super(
      `Não é possível reprocessar um documento no estado ${estadoAtual}. ` +
        'Documentos já conferidos por uma pessoa não são reprocessados automaticamente.',
    );
    this.name = 'ReprocessamentoInvalido';
    this.estadoAtual = estadoAtual;
  }
}

export interface ComandoDeReprocessamento {
  readonly documentoId: string;
  /** Sem motivo registrado, um reprocessamento vira um mistério em três meses. */
  readonly motivo: string | null;
  readonly solicitadoPor: string;
  readonly correlationId: string;
}

export interface ResultadoDeReprocessamento {
  readonly documento: Documento;
  readonly tarefaId: string;
}

export class ReprocessarDocumento {
  readonly #repositorio: DocumentoRepositorio;
  readonly #fila: FilaDeTrabalho;
  readonly #relogio: Relogio;
  readonly #ids: GeradorDeId;
  readonly #registrador: Registrador;
  readonly #auditoria: RegistroDeAuditoria;

  constructor(deps: {
    repositorio: DocumentoRepositorio;
    fila: FilaDeTrabalho;
    relogio: Relogio;
    ids: GeradorDeId;
    registrador: Registrador;
    auditoria: RegistroDeAuditoria;
  }) {
    this.#repositorio = deps.repositorio;
    this.#fila = deps.fila;
    this.#relogio = deps.relogio;
    this.#ids = deps.ids;
    this.#registrador = deps.registrador;
    this.#auditoria = deps.auditoria;
  }

  async executar(comando: ComandoDeReprocessamento): Promise<ResultadoDeReprocessamento> {
    const documento = await this.#repositorio.buscarPorId(comando.documentoId);
    if (documento === null) throw new DocumentoNaoEncontrado(comando.documentoId);

    // CONFERIDO é terminal: automação não desfaz trabalho humano
    // (docs/07 §7.1, docs/06 regra 3).
    if (!podeReprocessar(documento.estado)) {
      throw new ReprocessamentoInvalido(documento.estado);
    }

    const tarefaId = this.#ids.gerar();
    await this.#fila.enfileirar({
      tarefaId,
      documentoId: documento.id,
      correlationId: comando.correlationId,
      visivelEm: this.#relogio.agora(),
      // Marca a tarefa como forçada: o processamento pula a guarda.
      forcado: true,
    });

    this.#registrador.registrar('info', 'documento.reprocessamento_solicitado', {
      correlationId: comando.correlationId,
      documentoId: documento.id,
      tarefaId,
      solicitante: comando.solicitadoPor,
      estadoAnterior: documento.estado,
      motivo: comando.motivo,
    });

    // O motivo vai para a auditoria, e nao so para o log: reprocessamento sem
    // motivo registrado vira um misterio em tres meses (docs/06, regra 4).
    await this.#auditoria.registrar({
      id: this.#ids.gerar(),
      entidade: 'documento',
      entidadeId: documento.id,
      acao: 'REPROCESSAMENTO_SOLICITADO',
      ator: comando.solicitadoPor,
      atorTipo: 'API_KEY',
      dadosAntes: { estado: documento.estado },
      motivo: comando.motivo,
      correlationId: comando.correlationId,
      ocorridoEm: this.#relogio.agora(),
    });

    return { documento, tarefaId };
  }
}
