import { defineConfig } from 'vitest/config';

/**
 * Suíte unitária: domínio e aplicação, com dublês em memória.
 *
 * Roda sem rede, sem banco e sem credencial (AGENTS.md §6) — é o que permite
 * que ela seja rápida o bastante para rodar a cada salvamento. Os testes de
 * integração vivem em `vitest.integracao.config.ts`.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.teste.ts'],
    environment: 'node',
    testTimeout: 5_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.teste.ts', 'src/composition/**', 'src/infrastructure/**'],
    },
  },
});
