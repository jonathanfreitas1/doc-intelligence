import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/**
 * O cliente do Prisma.
 *
 * A partir da versão 7, o Prisma exige um adaptador de driver em tempo de
 * execução — a conexão não vem mais do `schema.prisma`. Ver
 * docs/DIVERGENCIAS.md (D-005).
 */
export function criarClientePrisma(urlDoBanco: string): PrismaClient {
  const adaptador = new PrismaPg({ connectionString: urlDoBanco });
  return new PrismaClient({ adapter: adaptador });
}

export type { PrismaClient };
