import type { FastifyInstance } from 'fastify';

/**
 * `/health` e `/health/pronto` são separados porque respondem a perguntas
 * diferentes do orquestrador:
 *
 *   /health        — o processo está vivo? decide REINICIAR.
 *   /health/pronto — as dependências respondem? decide MANDAR TRÁFEGO.
 *
 * Um processo vivo mas sem banco não deve receber tráfego, e também não deve
 * ser reiniciado: reiniciar não conserta o banco.
 */

export interface VerificacaoDeDependencias {
  (): Promise<Record<string, 'ok' | 'falha'>>;
}

export async function rotasDeSaude(
  app: FastifyInstance,
  verificar: VerificacaoDeDependencias,
): Promise<void> {
  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/health/pronto', async (_requisicao, resposta) => {
    const dependencias = await verificar();
    const tudoOk = Object.values(dependencias).every((estado) => estado === 'ok');

    return resposta
      .status(tudoOk ? 200 : 503)
      .send({ status: tudoOk ? 'pronto' : 'indisponivel', dependencias });
  });
}
