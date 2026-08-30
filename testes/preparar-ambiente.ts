/**
 * Carrega o `.env` antes da suíte de integração.
 *
 * `loadEnvFile` é nativo do Node (>=20.12), então isto não custa dependência.
 * No CI as variáveis já vêm do ambiente e o arquivo não existe.
 */
try {
  process.loadEnvFile('.env');
} catch {
  // sem .env local: as variáveis vêm do ambiente
}

if (!process.env.DATABASE_URL) {
  throw new Error(
    'DATABASE_URL não definida. A suíte de integração precisa de um PostgreSQL:\n' +
      '  docker compose up -d && npm run db:deploy\n' +
      'Para rodar apenas os testes que dispensam banco: npm test',
  );
}
