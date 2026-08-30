import type { Papel } from '../../composition/configuracao.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Nasce na borda e atravessa a fronteira assíncrona pela tarefa (RNF-30). */
    correlationId: string;
    /** Quem chamou. `undefined` só nas rotas abertas de saúde. */
    consumidor?: { nome: string; papel: Papel };
  }
}

export {};
