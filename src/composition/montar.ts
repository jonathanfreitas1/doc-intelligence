/**
 * Composition root: o único lugar que enxerga todas as camadas.
 *
 * É aqui — e só aqui — que as portas encontram seus adaptadores. Concentrar
 * essa violação necessária numa pasta explícita é melhor que espalhá-la por
 * `interfaces/` ou `infrastructure/` (docs/DIVERGENCIAS.md, D-001).
 */

import { ConsultarDocumento } from '../application/consultar-documento.js';
import { ReceberDocumento } from '../application/receber-documento.js';
import { GeradorUlid } from '../infrastructure/gerador-ulid.js';
import { ArmazenamentoEmDisco } from '../infrastructure/armazenamento/em-disco.js';
import { criarLoggerPino, RegistradorPino } from '../infrastructure/log/registrador-pino.js';
import { criarClientePrisma } from '../infrastructure/postgres/cliente.js';
import { PostgresDocumentoRepositorio } from '../infrastructure/postgres/documento-repositorio.js';
import { RelogioDoSistema } from '../infrastructure/relogio-do-sistema.js';
import type { Registrador } from '../ports/registrador.js';
import type { Configuracao } from './configuracao.js';

export interface Aplicacao {
  readonly configuracao: Configuracao;
  readonly registrador: Registrador;
  readonly receberDocumento: ReceberDocumento;
  readonly consultarDocumento: ConsultarDocumento;
  readonly verificarDependencias: () => Promise<Record<string, 'ok' | 'falha'>>;
  readonly encerrar: () => Promise<void>;
}

export function montarAplicacao(configuracao: Configuracao): Aplicacao {
  const registrador = new RegistradorPino(
    criarLoggerPino(configuracao.nivelDeLog, configuracao.logBonito),
  );

  const prisma = criarClientePrisma(configuracao.urlDoBanco);
  const repositorio = new PostgresDocumentoRepositorio(prisma);
  const armazenamento = new ArmazenamentoEmDisco(configuracao.diretorioDeArmazenamento);
  const relogio = new RelogioDoSistema();
  const ids = new GeradorUlid();

  return {
    configuracao,
    registrador,

    receberDocumento: new ReceberDocumento({
      repositorio,
      armazenamento,
      relogio,
      ids,
      registrador,
      tamanhoMaximoBytes: configuracao.tamanhoMaximoBytes,
    }),

    consultarDocumento: new ConsultarDocumento({ repositorio }),

    /**
     * Verifica de verdade, com uma consulta que vai até o banco. Um health
     * check que só confirma que o objeto existe responde "pronto" com o banco
     * fora do ar — que é pior que não ter health check.
     */
    verificarDependencias: async () => {
      const dependencias: Record<string, 'ok' | 'falha'> = {};

      try {
        await prisma.$queryRaw`SELECT 1`;
        dependencias.banco = 'ok';
      } catch {
        dependencias.banco = 'falha';
      }

      try {
        await armazenamento.existe('.verificacao-de-saude');
        dependencias.armazenamento = 'ok';
      } catch {
        dependencias.armazenamento = 'falha';
      }

      return dependencias;
    },

    encerrar: async () => {
      await prisma.$disconnect();
    },
  };
}
