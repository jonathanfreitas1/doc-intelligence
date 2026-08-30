/**
 * Composition root: o único lugar que enxerga todas as camadas.
 *
 * É aqui — e só aqui — que as portas encontram seus adaptadores. Concentrar
 * essa violação necessária numa pasta explícita é melhor que espalhá-la por
 * `interfaces/` ou `infrastructure/` (docs/DIVERGENCIAS.md, D-001).
 */

import { ConsultarDocumento } from '../application/consultar-documento.js';
import { ListarDocumentos } from '../application/listar-documentos.js';
import { ObterArquivo } from '../application/obter-arquivo.js';
import { ProcessarDocumento } from '../application/processar-documento.js';
import { ReprocessarDocumento } from '../application/reprocessar-documento.js';
import { ReceberDocumento } from '../application/receber-documento.js';
import { GeradorUlid } from '../infrastructure/gerador-ulid.js';
import { ArmazenamentoEmDisco } from '../infrastructure/armazenamento/em-disco.js';
import { CatalogoDePrompts } from '../infrastructure/extrator/catalogo-de-prompts.js';
import { ExtratorMock } from '../infrastructure/extrator/mock.js';
import { criarLoggerPino, RegistradorPino } from '../infrastructure/log/registrador-pino.js';
import { criarClientePrisma } from '../infrastructure/postgres/cliente.js';
import { PostgresDocumentoRepositorio } from '../infrastructure/postgres/documento-repositorio.js';
import { PostgresFilaDeTrabalho } from '../infrastructure/postgres/fila-de-trabalho.js';
import { PostgresProcessamentoRepositorio } from '../infrastructure/postgres/processamento-repositorio.js';
import { PostgresRegistroDeAuditoria } from '../infrastructure/postgres/registro-de-auditoria.js';
import { RelogioDoSistema } from '../infrastructure/relogio-do-sistema.js';
import type { FilaDeTrabalho } from '../ports/fila-de-trabalho.js';
import type { Registrador } from '../ports/registrador.js';
import { LacoDoWorker } from '../worker/laco.js';
import type { Configuracao } from './configuracao.js';

export interface Aplicacao {
  readonly configuracao: Configuracao;
  readonly registrador: Registrador;
  readonly receberDocumento: ReceberDocumento;
  readonly consultarDocumento: ConsultarDocumento;
  readonly listarDocumentos: ListarDocumentos;
  readonly obterArquivo: ObterArquivo;
  readonly reprocessarDocumento: ReprocessarDocumento;
  readonly fila: FilaDeTrabalho;
  readonly extrator: ExtratorMock;
  /** Criado sob demanda: o processo da API não precisa de um laço rodando. */
  readonly criarLacoDoWorker: () => LacoDoWorker;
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
  const fila = new PostgresFilaDeTrabalho(prisma, { leaseMs: configuracao.leaseTarefaMs });
  const processamento = new PostgresProcessamentoRepositorio(prisma);
  const auditoria = new PostgresRegistroDeAuditoria(prisma, registrador);

  // Carregado no BOOT: prompt faltando derruba o processo na inicializacao, e
  // nao as 9h05 do pico (docs/08 section 8.7).
  const catalogoDePrompts = CatalogoDePrompts.carregar();
  const extrator = new ExtratorMock({
    cenario: configuracao.cenarioDoMock,
    catalogo: catalogoDePrompts,
  });

  return {
    configuracao,
    registrador,

    receberDocumento: new ReceberDocumento({
      repositorio,
      armazenamento,
      relogio,
      ids,
      registrador,
      auditoria,
      tamanhoMaximoBytes: configuracao.tamanhoMaximoBytes,
    }),

    consultarDocumento: new ConsultarDocumento({ repositorio, processamento }),

    listarDocumentos: new ListarDocumentos({ repositorio }),

    obterArquivo: new ObterArquivo({
      repositorio,
      armazenamento,
      registrador,
      auditoria,
      ids,
      relogio,
    }),

    reprocessarDocumento: new ReprocessarDocumento({
      repositorio,
      fila,
      relogio,
      ids,
      registrador,
      auditoria,
    }),

    fila,
    extrator,

    criarLacoDoWorker: () =>
      new LacoDoWorker({
        fila,
        executor: new ProcessarDocumento({
          documentos: repositorio,
          processamento,
          armazenamento,
          extrator,
          fila,
          relogio,
          ids,
          registrador,
          auditoria,
          opcoes: { timeoutDaChamadaMs: configuracao.timeoutDaChamadaMs },
        }),
        registrador,
        relogio,
        opcoes: {
          identificador: configuracao.workerId,
          tamanhoDoLote: configuracao.workerLote,
          intervaloOciosoMs: configuracao.workerIntervaloOciosoMs,
          intervaloDeRecuperacaoMs: configuracao.workerRecuperacaoMs,
          intervaloDeMedicaoMs: configuracao.workerMedicaoMs,
        },
      }),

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
