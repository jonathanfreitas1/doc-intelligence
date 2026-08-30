/**
 * Cenários do extrator mock (docs/15 §15.6).
 *
 * O mock não é um `return { tipo: 'RG' }`. Se ele fosse trivial, nenhum caminho
 * de erro teria teste — e os caminhos de erro são metade do valor desta
 * arquitetura. Cada cenário abaixo existe para exercitar uma linha da tabela
 * de categorias de erro em docs/08 §8.1.
 */

import type { CategoriaDeErro } from '../../domain/erros.js';

export const CENARIOS = [
  'sucesso-rapido',
  'sucesso-lento',
  'baixa-confianca',
  'falha-transitoria',
  'falha-permanente',
  'timeout',
  'schema-invalido',
  'recusa',
] as const;

export type Cenario = (typeof CENARIOS)[number];

export interface Comportamento {
  readonly latenciaMs: number;
  /** Categoria a lançar; `null` significa sucesso. */
  readonly erro: CategoriaDeErro | null;
  /**
   * Falha apenas nas N primeiras chamadas de cada documento e depois sucede.
   * É o que permite testar retry que se recupera (CA4) sem depender de sorte.
   */
  readonly falharNasPrimeiras: number;
  /** Força a confiança devolvida, para exercitar o roteamento (CA3). */
  readonly confiancaForcada: number | null;
  /** Ignora o sinal de aborto e dorme além do prazo, para testar timeout (CA6). */
  readonly excedeOPrazo: boolean;
}

const PADRAO: Comportamento = {
  latenciaMs: 5,
  erro: null,
  falharNasPrimeiras: 0,
  confiancaForcada: null,
  excedeOPrazo: false,
};

export const COMPORTAMENTOS: Readonly<Record<Cenario, Comportamento>> = {
  'sucesso-rapido': PADRAO,

  // Simula a faixa real do fato (a): 5 a 40 segundos. Reduzido para não tornar
  // a suíte lenta; a proporção é o que importa.
  'sucesso-lento': { ...PADRAO, latenciaMs: 800 },

  // Confiança abaixo de todos os limiares: o documento deve ir para conferência
  // sem nunca ser aprovado automaticamente.
  'baixa-confianca': { ...PADRAO, confiancaForcada: 0.35 },

  // Falha duas vezes e sucede na terceira: o caminho que o retry existe para
  // resolver.
  'falha-transitoria': { ...PADRAO, erro: 'INDISPONIVEL', falharNasPrimeiras: 2 },

  // Falha sempre: o documento precisa terminar em FALHA_PERMANENTE, visível e
  // reprocessável — nunca perdido em silêncio.
  'falha-permanente': { ...PADRAO, erro: 'INDISPONIVEL', falharNasPrimeiras: Number.MAX_SAFE_INTEGER },

  'timeout': { ...PADRAO, excedeOPrazo: true, latenciaMs: 60_000 },

  // Resposta 200 com JSON fora do contrato — o modo de falha mais perigoso de
  // um LLM, porque parece que deu certo.
  'schema-invalido': { ...PADRAO, erro: 'SCHEMA_INVALIDO', falharNasPrimeiras: Number.MAX_SAFE_INTEGER },

  // O fornecedor recusa analisar documento de identidade por política própria.
  // Não é retentável e não é falha: o caminho certo é o humano (R-22).
  'recusa': { ...PADRAO, erro: 'RECUSA_DE_CONTEUDO', falharNasPrimeiras: Number.MAX_SAFE_INTEGER },
};

export function ehCenario(valor: string): valor is Cenario {
  return (CENARIOS as readonly string[]).includes(valor);
}
