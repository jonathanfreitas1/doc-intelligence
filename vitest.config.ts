import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Testes de domínio e aplicação convivem com o código que testam
    // (`*.teste.ts`); integração e ponta a ponta ficam em `testes/`.
    include: ['src/**/*.teste.ts', 'testes/**/*.teste.ts'],
    environment: 'node',
    // A suíte roda sem rede e sem credencial (AGENTS.md §6). Um teste que
    // demora mais que isso está esperando algo que não deveria existir.
    testTimeout: 15_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.teste.ts', 'src/composicao/**'],
    },
  },
});
