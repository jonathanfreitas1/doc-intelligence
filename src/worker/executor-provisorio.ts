/**
 * Executor provisório — ETAPA 6.
 *
 * Conclui a tarefa sem processar nada. Existe para que a mecânica da fila
 * (claim, lease, recuperação de órfãs, concorrência entre workers) seja
 * provada ISOLADAMENTE, antes de haver um fornecedor de IA no caminho para
 * confundir bug de corrida com bug de integração.
 *
 * A etapa 7 substitui isto por `ProcessarDocumento`, e este arquivo é
 * removido. Se ele ainda existir depois da etapa 7, é código morto.
 */

import type { Tarefa } from '../ports/fila-de-trabalho.js';
import type { FilaDeTrabalho } from '../ports/fila-de-trabalho.js';
import type { Registrador } from '../ports/registrador.js';
import type { ExecutorDeTarefa } from './laco.js';

export class ExecutorProvisorio implements ExecutorDeTarefa {
  readonly #fila: FilaDeTrabalho;
  readonly #registrador: Registrador;

  constructor(deps: { fila: FilaDeTrabalho; registrador: Registrador }) {
    this.#fila = deps.fila;
    this.#registrador = deps.registrador;
  }

  async executar(tarefa: Tarefa, worker: string): Promise<void> {
    this.#registrador.registrar('warn', 'tarefa.concluida_sem_processar', {
      tarefaId: tarefa.id,
      documentoId: tarefa.documentoId,
      correlationId: tarefa.correlationId,
      tentativa: tarefa.tentativas,
      motivo: 'executor provisório da etapa 6 — o processamento entra na etapa 7',
    });

    await this.#fila.concluir(tarefa.id, worker);
  }
}
