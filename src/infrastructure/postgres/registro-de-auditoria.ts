import type { Prisma } from '@prisma/client';

import type {
  EventoParaAuditar,
  RegistroDeAuditoria,
} from '../../ports/registro-de-auditoria.js';
import type { Registrador } from '../../ports/registrador.js';
import type { PrismaClient } from './cliente.js';

export class PostgresRegistroDeAuditoria implements RegistroDeAuditoria {
  readonly #prisma: PrismaClient;
  readonly #registrador: Registrador;

  constructor(prisma: PrismaClient, registrador: Registrador) {
    this.#prisma = prisma;
    this.#registrador = registrador;
  }

  async registrar(evento: EventoParaAuditar): Promise<void> {
    try {
      await this.#prisma.eventoAuditoria.create({
        data: {
          id: evento.id,
          entidade: evento.entidade,
          entidadeId: evento.entidadeId,
          acao: evento.acao,
          ator: evento.ator,
          atorTipo: evento.atorTipo,
          // Espalhados condicionalmente: com `exactOptionalPropertyTypes`, o
          // Prisma distingue "campo ausente" de "campo com undefined", e só o
          // primeiro é aceito para colunas JSON opcionais.
          ...(evento.dadosAntes
            ? { dadosAntes: evento.dadosAntes as Prisma.InputJsonValue }
            : {}),
          ...(evento.dadosDepois
            ? { dadosDepois: evento.dadosDepois as Prisma.InputJsonValue }
            : {}),
          motivo: evento.motivo ?? null,
          correlationId: evento.correlationId,
          ocorridoEm: evento.ocorridoEm,
        },
      });
    } catch (erro) {
      // Nunca propaga: auditoria que derruba a operação principal transforma
      // um problema de observabilidade em indisponibilidade. A falha fica
      // visível como erro no log, que é onde alguém vai procurar.
      this.#registrador.registrar('error', 'auditoria.falhou', {
        correlationId: evento.correlationId,
        acao: evento.acao,
        entidadeId: evento.entidadeId,
        detalhe: String(erro instanceof Error ? erro.message : erro).slice(0, 200),
      });
    }
  }
}
