import { defineConfig, env } from 'prisma/config';

// O Prisma 7 não lê o `.env` sozinho. `loadEnvFile` é nativo do Node (>=20.12),
// então isto não custa uma dependência. Falha em silêncio quando o arquivo não
// existe — no CI as variáveis já vêm do ambiente.
try {
  process.loadEnvFile('.env');
} catch {
  // sem .env local: as variáveis vêm do ambiente
}

/**
 * Configuração do Prisma CLI.
 *
 * A partir do Prisma 7, a URL de conexão não vive mais no `schema.prisma` —
 * ela fica aqui, e o cliente em tempo de execução recebe um adaptador de
 * driver. Ver docs/DIVERGENCIAS.md (D-005).
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: env('DATABASE_URL'),
  },
  migrations: {
    path: 'prisma/migrations',
  },
});
