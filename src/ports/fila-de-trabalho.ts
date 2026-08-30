/**
 * A fila de trabalho.
 *
 * A implementação de produção é uma tabela no próprio PostgreSQL, com
 * `FOR UPDATE SKIP LOCKED` e lease expirável (ADR-002). A porta existe para
 * que essa escolha possa ser revista sem tocar na aplicação — e para que os
 * testes de caso de uso rodem sem banco.
 *
 * A garantia é *at-least-once*, não *exactly-once* — que não existe em sistema
 * distribuído. A propriedade real do sistema é "entrega ao menos uma vez,
 * executa efeito colateral uma vez", e a segunda metade é responsabilidade da
 * guarda de idempotência no processamento, não desta porta (docs/10 §10.1).
 */

export interface Tarefa {
  readonly id: string;
  readonly documentoId: string;
  readonly tentativas: number;
  readonly correlationId: string;
  readonly reservadaAte: Date;
}

export interface FilaDeTrabalho {
  /**
   * Reivindica até `limite` tarefas, marcando-as como reservadas na MESMA
   * instrução que as seleciona — não há janela entre "escolhi" e "reservei".
   *
   * O incremento de tentativas acontece aqui, no claim, e não na conclusão:
   * assim uma tarefa que derruba o worker repetidamente esgota as tentativas e
   * para, em vez de matar workers para sempre.
   */
  reivindicar(worker: string, limite: number): Promise<readonly Tarefa[]>;

  concluir(tarefaId: string, worker: string): Promise<void>;

  /** Devolve a tarefa à fila, invisível até `visivelEm` (o backoff). */
  reagendar(tarefaId: string, worker: string, visivelEm: Date): Promise<void>;

  /** Marca como falha definitiva. O documento continua visível e reprocessável. */
  falhar(tarefaId: string, worker: string, categoriaDoErro: string): Promise<void>;

  /**
   * Devolve à fila as tarefas cujo lease expirou — worker morto por deploy,
   * OOM ou reinício. Sem isto, a tarefa fica `EM_EXECUCAO` para sempre, que é
   * o modo de falha clássico de fila caseira e o motivo pelo qual "fila em
   * banco" tem má fama (docs/10 §10.1).
   */
  recuperarOrfas(agora: Date): Promise<number>;

  /** Profundidade e idade do item mais antigo — transforma "está lento" em número. */
  medir(): Promise<{ pendentes: number; emExecucao: number; idadeMaisAntigaMs: number | null }>;
}
