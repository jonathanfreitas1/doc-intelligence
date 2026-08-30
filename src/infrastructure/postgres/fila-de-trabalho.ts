/**
 * A fila, sobre o próprio PostgreSQL (ADR-002).
 *
 * Tudo o que importa está no `reivindicar`: selecionar, travar e marcar
 * acontecem numa ÚNICA instrução, então não existe janela entre "escolhi" e
 * "reservei". `SKIP LOCKED` faz cada worker pular as linhas que outro já
 * travou, em vez de esperar por elas — sem isso, N workers formam fila atrás
 * da mesma linha e a concorrência vira serialização com passos extras.
 *
 * O Prisma não expressa `FOR UPDATE SKIP LOCKED`, então este arquivo usa SQL
 * cru. É a verruga assumida em ADR-013, e fica contida aqui.
 */

import type { FilaDeTrabalho, Tarefa } from '../../ports/fila-de-trabalho.js';
import type { PrismaClient } from './cliente.js';

interface LinhaDaTarefa {
  id: string;
  documento_id: string;
  tipo: string;
  tentativas: number;
  correlation_id: string;
  reservada_ate: Date;
}

/** Tarefa criada por pedido explicito de reprocessamento (RNF-43). */
const TIPO_REPROCESSAMENTO = 'REPROCESSAR_DOCUMENTO';

export interface OpcoesDaFila {
  /**
   * Quanto tempo a reserva vale. Deve ser bem maior que o prazo total de uma
   * tarefa: expirar cedo demais causa processamento duplicado — que a guarda
   * de idempotência neutraliza, mas prevenir é melhor (docs/08 §8.3).
   */
  readonly leaseMs: number;
}

export class PostgresFilaDeTrabalho implements FilaDeTrabalho {
  readonly #prisma: PrismaClient;
  readonly #leaseMs: number;

  constructor(prisma: PrismaClient, opcoes: OpcoesDaFila) {
    this.#prisma = prisma;
    this.#leaseMs = opcoes.leaseMs;
  }

  async enfileirar(dados: {
    tarefaId: string;
    documentoId: string;
    correlationId: string;
    visivelEm: Date;
    forcado: boolean;
  }): Promise<void> {
    await this.#prisma.tarefa.create({
      data: {
        id: dados.tarefaId,
        documentoId: dados.documentoId,
        tipo: dados.forcado ? TIPO_REPROCESSAMENTO : 'PROCESSAR_DOCUMENTO',
        estado: 'PENDENTE',
        visivelEm: dados.visivelEm,
        correlationId: dados.correlationId,
      },
    });
  }

  async reivindicar(worker: string, limite: number): Promise<readonly Tarefa[]> {
    // Sem arredondar: `make_interval(secs => ...)` aceita fração, e arredondar
    // para cima transformaria qualquer lease abaixo de 1s num segundo inteiro
    // — uma perda de precisão silenciosa que só apareceu no teste de órfãs.
    const leaseSegundos = this.#leaseMs / 1000;

    const linhas = await this.#prisma.$queryRaw<LinhaDaTarefa[]>`
      UPDATE "tarefa"
         SET "estado"        = 'EM_EXECUCAO'::"EstadoTarefa",
             "reservada_por" = ${worker},
             "reservada_ate" = now() + make_interval(secs => ${leaseSegundos}),
             -- Incrementado no CLAIM, e não na conclusão: assim um documento
             -- que derruba o worker esgota as tentativas e para, em vez de
             -- matar workers para sempre (docs/10 §10.1).
             "tentativas"    = "tarefa"."tentativas" + 1,
             "atualizada_em" = now()
       WHERE "id" IN (
             SELECT "id" FROM "tarefa"
              WHERE "estado" = 'PENDENTE'::"EstadoTarefa"
                AND "visivel_em" <= now()
              ORDER BY "prioridade" DESC, "criada_em"
              FOR UPDATE SKIP LOCKED
              LIMIT ${limite}
       )
      RETURNING "id", "documento_id", "tipo", "tentativas", "correlation_id", "reservada_ate"
    `;

    return linhas.map((linha) => ({
      id: linha.id,
      documentoId: linha.documento_id,
      tentativas: linha.tentativas,
      correlationId: linha.correlation_id,
      reservadaAte: linha.reservada_ate,
      forcado: linha.tipo === TIPO_REPROCESSAMENTO,
    }));
  }

  /**
   * Todas as transições abaixo exigem `reservada_por = worker`.
   *
   * É a proteção contra a corrida entre expiração de lease e conclusão: se o
   * lease já expirou e outro worker pegou a tarefa, a conclusão do worker
   * antigo afeta zero linhas e é descartada — em vez de sobrescrever o
   * trabalho do novo (docs/10 §10.4).
   */
  async concluir(tarefaId: string, worker: string): Promise<void> {
    await this.#prisma.$executeRaw`
      UPDATE "tarefa"
         SET "estado" = 'CONCLUIDA'::"EstadoTarefa",
             "reservada_por" = NULL,
             "reservada_ate" = NULL,
             "atualizada_em" = now()
       WHERE "id" = ${tarefaId} AND "reservada_por" = ${worker}
    `;
  }

  async reagendar(tarefaId: string, worker: string, visivelEm: Date): Promise<void> {
    await this.#prisma.$executeRaw`
      UPDATE "tarefa"
         SET "estado" = 'PENDENTE'::"EstadoTarefa",
             "reservada_por" = NULL,
             "reservada_ate" = NULL,
             -- O backoff mora aqui, e não num sleep do worker: worker dormindo
             -- é worker desperdiçado, e um reinício perderia o agendamento.
             "visivel_em" = ${visivelEm},
             "atualizada_em" = now()
       WHERE "id" = ${tarefaId} AND "reservada_por" = ${worker}
    `;
  }

  async falhar(tarefaId: string, worker: string, categoriaDoErro: string): Promise<void> {
    await this.#prisma.$executeRaw`
      UPDATE "tarefa"
         SET "estado" = 'FALHA'::"EstadoTarefa",
             "ultimo_erro_categoria" = ${categoriaDoErro}::"CategoriaErro",
             "reservada_por" = NULL,
             "reservada_ate" = NULL,
             "atualizada_em" = now()
       WHERE "id" = ${tarefaId} AND "reservada_por" = ${worker}
    `;
  }

  /**
   * Devolve à fila o que ficou preso em worker morto — deploy, OOM, máquina
   * reiniciada. Sem isto a tarefa fica EM_EXECUCAO para sempre, que é o modo
   * de falha clássico de fila caseira e a razão pela qual "fila em banco" tem
   * má fama (RNF-51).
   */
  async recuperarOrfas(agora: Date): Promise<number> {
    return this.#prisma.$executeRaw`
      UPDATE "tarefa"
         SET "estado" = 'PENDENTE'::"EstadoTarefa",
             "reservada_por" = NULL,
             "reservada_ate" = NULL,
             "visivel_em" = ${agora},
             "atualizada_em" = now()
       WHERE "estado" = 'EM_EXECUCAO'::"EstadoTarefa"
         AND "reservada_ate" < ${agora}
    `;
  }

  /** Transforma "está lento" em número (docs/11 §11.3). */
  async medir(): Promise<{
    pendentes: number;
    emExecucao: number;
    idadeMaisAntigaMs: number | null;
  }> {
    const [linha] = await this.#prisma.$queryRaw<
      { pendentes: bigint; em_execucao: bigint; idade_ms: number | null }[]
    >`
      SELECT
        count(*) FILTER (WHERE "estado" = 'PENDENTE'::"EstadoTarefa")     AS pendentes,
        count(*) FILTER (WHERE "estado" = 'EM_EXECUCAO'::"EstadoTarefa")  AS em_execucao,
        EXTRACT(EPOCH FROM (now() - min("criada_em") FILTER (
          WHERE "estado" IN ('PENDENTE'::"EstadoTarefa", 'EM_EXECUCAO'::"EstadoTarefa")
        ))) * 1000 AS idade_ms
      FROM "tarefa"
    `;

    return {
      pendentes: Number(linha?.pendentes ?? 0),
      emExecucao: Number(linha?.em_execucao ?? 0),
      idadeMaisAntigaMs: linha?.idade_ms === null ? null : Math.round(Number(linha?.idade_ms ?? 0)),
    };
  }
}
