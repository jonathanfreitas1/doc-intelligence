/**
 * Leitura e validação da configuração de ambiente.
 *
 * Falha no boot, e não na primeira requisição. Um sistema que sobe com
 * configuração inválida e só descobre isso às 9h05 do pico é pior que um
 * sistema que se recusa a subir.
 */

import { z } from 'zod';

import { CENARIOS } from '../infrastructure/extrator/cenarios.js';
import type { Cenario } from '../infrastructure/extrator/cenarios.js';

const PAPEIS = ['servico', 'admin'] as const;
export type Papel = (typeof PAPEIS)[number];

export interface Consumidor {
  readonly nome: string;
  readonly papel: Papel;
}

const esquema = z.object({
  PORTA: z.coerce.number().int().min(1).max(65_535).default(3000),
  NIVEL_DE_LOG: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  LOG_BONITO: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),
  CHAVES_DE_API: z.string().min(1, 'CHAVES_DE_API é obrigatória'),
  DIRETORIO_DE_ARMAZENAMENTO: z.string().default('./storage'),
  TAMANHO_MAXIMO_BYTES: z.coerce.number().int().positive().default(26_214_400),

  // Extrator (ADR-004). Só `mock` existe no MVP — o adaptador real depende da
  // decisão registrada em ADR-015.
  EXTRATOR: z.enum(['mock']).default('mock'),
  CENARIO_DO_MOCK: z.enum(CENARIOS).default('sucesso-rapido'),
  TIMEOUT_CHAMADA_MS: z.coerce.number().int().positive().default(45_000),

  // Fila e worker (docs/08 §8.3, docs/10 §10.1)
  WORKER_ID: z.string().default(''),
  LEASE_TAREFA_MS: z.coerce.number().int().positive().default(300_000),
  WORKER_LOTE: z.coerce.number().int().positive().max(50).default(1),
  WORKER_INTERVALO_OCIOSO_MS: z.coerce.number().int().positive().default(1_000),
  WORKER_RECUPERACAO_MS: z.coerce.number().int().positive().default(30_000),
  WORKER_MEDICAO_MS: z.coerce.number().int().positive().default(30_000),
});

export interface Configuracao {
  readonly porta: number;
  readonly nivelDeLog: 'debug' | 'info' | 'warn' | 'error';
  readonly logBonito: boolean;
  readonly urlDoBanco: string;
  /** chave → consumidor. A chave é o segredo; o nome é o que vai para auditoria. */
  readonly consumidores: ReadonlyMap<string, Consumidor>;
  readonly diretorioDeArmazenamento: string;
  readonly tamanhoMaximoBytes: number;
  readonly extrator: 'mock';
  readonly cenarioDoMock: Cenario;
  readonly timeoutDaChamadaMs: number;
  readonly workerId: string;
  readonly leaseTarefaMs: number;
  readonly workerLote: number;
  readonly workerIntervaloOciosoMs: number;
  readonly workerRecuperacaoMs: number;
  readonly workerMedicaoMs: number;
}

/**
 * Formato: `nome:chave:papel,nome2:chave2:papel2`.
 *
 * Escolhido por caber numa variável de ambiente sem exigir um arquivo de
 * segredos no MVP (ADR-012). Em produção isto vem de um cofre, e a troca é
 * neste ponto.
 */
function interpretarChaves(bruto: string): ReadonlyMap<string, Consumidor> {
  const mapa = new Map<string, Consumidor>();

  for (const entrada of bruto.split(',')) {
    const limpa = entrada.trim();
    if (limpa === '') continue;

    const partes = limpa.split(':');
    if (partes.length !== 3) {
      throw new Error(
        `CHAVES_DE_API inválida: cada entrada deve ser "nome:chave:papel", recebido ${partes.length} partes`,
      );
    }

    const [nome = '', chave = '', papel = ''] = partes;
    if (nome === '' || chave === '') {
      throw new Error('CHAVES_DE_API inválida: nome e chave não podem ser vazios');
    }
    if (!PAPEIS.includes(papel as Papel)) {
      throw new Error(`CHAVES_DE_API inválida: papel "${papel}" não existe (use ${PAPEIS.join(' ou ')})`);
    }
    if (mapa.has(chave)) {
      throw new Error('CHAVES_DE_API inválida: duas entradas com a mesma chave');
    }

    mapa.set(chave, { nome, papel: papel as Papel });
  }

  if (mapa.size === 0) throw new Error('CHAVES_DE_API não definiu nenhum consumidor');
  return mapa;
}

export function carregarConfiguracao(ambiente: NodeJS.ProcessEnv = process.env): Configuracao {
  const resultado = esquema.safeParse(ambiente);

  if (!resultado.success) {
    const problemas = resultado.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuração inválida:\n${problemas}`);
  }

  const bruto = resultado.data;

  return {
    porta: bruto.PORTA,
    nivelDeLog: bruto.NIVEL_DE_LOG,
    logBonito: bruto.LOG_BONITO,
    urlDoBanco: bruto.DATABASE_URL,
    consumidores: interpretarChaves(bruto.CHAVES_DE_API),
    diretorioDeArmazenamento: bruto.DIRETORIO_DE_ARMAZENAMENTO,
    tamanhoMaximoBytes: bruto.TAMANHO_MAXIMO_BYTES,
    // Sem WORKER_ID definido, cada processo se identifica sozinho. O
    // identificador precisa ser único: é ele que decide quem tem direito de
    // concluir cada tarefa (docs/10 §10.4).
    extrator: bruto.EXTRATOR,
    cenarioDoMock: bruto.CENARIO_DO_MOCK,
    timeoutDaChamadaMs: bruto.TIMEOUT_CHAMADA_MS,
    workerId: bruto.WORKER_ID !== '' ? bruto.WORKER_ID : `worker-${process.pid}`,
    leaseTarefaMs: bruto.LEASE_TAREFA_MS,
    workerLote: bruto.WORKER_LOTE,
    workerIntervaloOciosoMs: bruto.WORKER_INTERVALO_OCIOSO_MS,
    workerRecuperacaoMs: bruto.WORKER_RECUPERACAO_MS,
    workerMedicaoMs: bruto.WORKER_MEDICAO_MS,
  };
}
