import { defineConfig } from 'vitest/config';

/**
 * Suíte de integração: fala com um PostgreSQL de verdade.
 *
 * Separada da unitária de propósito. Um teste que precisa de banco não pode
 * ficar escondido no meio dos que não precisam — quem roda `npm test` deve
 * saber exatamente o que está exercitando.
 *
 *   docker compose up -d && npm run db:deploy && npm run test:integracao
 */
export default defineConfig({
  test: {
    include: ['testes/**/*.teste.ts'],
    environment: 'node',
    setupFiles: ['testes/preparar-ambiente.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // Suítes que compartilham o mesmo banco não podem truncar tabelas em
    // paralelo: uma apagaria os dados da outra no meio da execução.
    fileParallelism: false,
  },
});
