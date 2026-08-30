/**
 * O laço do worker.
 *
 * Reivindica, entrega ao executor, repete. Não sabe nada sobre IA, prompts ou
 * documentos — trocar o que acontece com a tarefa é trocar o `ExecutorDeTarefa`
 * (é assim que a etapa 7 pluga o processamento real sem tocar aqui).
 */

import type { FilaDeTrabalho, Tarefa } from '../ports/fila-de-trabalho.js';
import type { Registrador } from '../ports/registrador.js';
import type { Relogio } from '../ports/relogio.js';

export interface ExecutorDeTarefa {
  /**
   * Responsável pelo desfecho da tarefa: concluir, reagendar ou falhar. O laço
   * só entrega — quem sabe se o erro é retentável é quem processa.
   */
  executar(tarefa: Tarefa, worker: string): Promise<void>;
}

export interface OpcoesDoLaco {
  readonly identificador: string;
  /** 1 no MVP: reivindicar em lote aumenta o trabalho perdido quando o worker morre. */
  readonly tamanhoDoLote: number;
  /** Espera quando a fila está vazia. Imediato enquanto houver trabalho. */
  readonly intervaloOciosoMs: number;
  readonly intervaloDeRecuperacaoMs: number;
  /** De quanto em quanto tempo emitir a profundidade da fila. */
  readonly intervaloDeMedicaoMs: number;
}

export class LacoDoWorker {
  readonly #fila: FilaDeTrabalho;
  readonly #executor: ExecutorDeTarefa;
  readonly #registrador: Registrador;
  readonly #relogio: Relogio;
  readonly #opcoes: OpcoesDoLaco;

  #rodando = false;
  #parando: (() => void) | null = null;
  #ultimaRecuperacao = 0;
  #ultimaMedicao = 0;

  constructor(deps: {
    fila: FilaDeTrabalho;
    executor: ExecutorDeTarefa;
    registrador: Registrador;
    relogio: Relogio;
    opcoes: OpcoesDoLaco;
  }) {
    this.#fila = deps.fila;
    this.#executor = deps.executor;
    this.#registrador = deps.registrador;
    this.#relogio = deps.relogio;
    this.#opcoes = deps.opcoes;
  }

  async iniciar(): Promise<void> {
    this.#rodando = true;
    const { identificador } = this.#opcoes;
    this.#registrador.registrar('info', 'worker.iniciado', { worker: identificador });

    while (this.#rodando) {
      try {
        await this.#recuperarOrfasSeForHora();
        await this.#medirSeForHora();

        const tarefas = await this.#fila.reivindicar(identificador, this.#opcoes.tamanhoDoLote);

        if (tarefas.length === 0) {
          await this.#esperar(this.#opcoes.intervaloOciosoMs);
          continue;
        }

        for (const tarefa of tarefas) {
          if (!this.#rodando) break;
          await this.#processarComRedeDeSeguranca(tarefa);
        }
      } catch (erro) {
        // Falha na própria mecânica da fila (banco fora do ar, por exemplo).
        // Não pode derrubar o worker: ele espera e tenta de novo, do mesmo
        // jeito que espera quando não há trabalho.
        this.#registrador.registrar('error', 'worker.erro_no_laco', {
          worker: identificador,
          detalhe: String(erro instanceof Error ? erro.message : erro).slice(0, 300),
        });
        await this.#esperar(this.#opcoes.intervaloOciosoMs);
      }
    }

    this.#registrador.registrar('info', 'worker.encerrado', { worker: identificador });
  }

  /** Para de reivindicar. A tarefa em andamento termina antes. */
  parar(): void {
    this.#rodando = false;
    this.#parando?.();
  }

  async #processarComRedeDeSeguranca(tarefa: Tarefa): Promise<void> {
    try {
      await this.#executor.executar(tarefa, this.#opcoes.identificador);
    } catch (erro) {
      // O executor deveria ter decidido o desfecho. Se ele mesmo quebrou, a
      // tarefa ficaria EM_EXECUCAO até o lease expirar — funciona, mas atrasa.
      // Marcar como falha aqui torna o problema visível de imediato.
      this.#registrador.registrar('error', 'worker.executor_quebrou', {
        worker: this.#opcoes.identificador,
        tarefaId: tarefa.id,
        documentoId: tarefa.documentoId,
        correlationId: tarefa.correlationId,
        detalhe: String(erro instanceof Error ? erro.message : erro).slice(0, 300),
      });
      await this.#fila
        .falhar(tarefa.id, this.#opcoes.identificador, 'ERRO_FORNECEDOR')
        .catch(() => undefined);
    }
  }

  async #recuperarOrfasSeForHora(): Promise<void> {
    const agora = this.#relogio.agora();
    if (agora.getTime() - this.#ultimaRecuperacao < this.#opcoes.intervaloDeRecuperacaoMs) return;

    this.#ultimaRecuperacao = agora.getTime();
    const recuperadas = await this.#fila.recuperarOrfas(agora);

    if (recuperadas > 0) {
      this.#registrador.registrar('warn', 'tarefa.orfas_recuperadas', {
        worker: this.#opcoes.identificador,
        quantidade: recuperadas,
      });
    }
  }

  /**
   * Emite a profundidade da fila periodicamente.
   *
   * É o que transforma "está lento" em número (docs/11 §11.3): profundidade
   * crescendo significa que a vazão não acompanha a chegada, e é o alarme mais
   * útil deste sistema. Sem isso, o pico de 9h às 11h só apareceria como
   * reclamação.
   */
  async #medirSeForHora(): Promise<void> {
    const agora = this.#relogio.agora();
    if (agora.getTime() - this.#ultimaMedicao < this.#opcoes.intervaloDeMedicaoMs) return;

    this.#ultimaMedicao = agora.getTime();
    const medida = await this.#fila.medir();

    this.#registrador.registrar('info', 'fila.profundidade', {
      worker: this.#opcoes.identificador,
      pendentes: medida.pendentes,
      emExecucao: medida.emExecucao,
      idadeMaisAntigaSegundos:
        medida.idadeMaisAntigaMs === null ? null : Math.round(medida.idadeMaisAntigaMs / 1000),
    });
  }

  /** Espera cancelável: `parar()` interrompe em vez de aguardar o intervalo inteiro. */
  #esperar(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const temporizador = setTimeout(() => {
        this.#parando = null;
        resolve();
      }, ms);

      this.#parando = () => {
        clearTimeout(temporizador);
        this.#parando = null;
        resolve();
      };
    });
  }
}
