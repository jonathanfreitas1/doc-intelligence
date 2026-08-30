/**
 * As categorias de erro do fornecedor de IA, e o que fazer com cada uma.
 *
 * A categoria é enum e não texto livre porque é ela que permite DECIDIR: um
 * campo `erro: string` não permite decidir nada, e é o que a maioria dos
 * sistemas que integram modelos de linguagem tem (ADR-016).
 *
 * Duas escolhas não óbvias, ambas deliberadas:
 *
 * - SCHEMA_INVALIDO não é "sucesso ruim", é falha. Uma resposta 200 com JSON
 *   fora do contrato é o modo de falha mais perigoso de um LLM, porque parece
 *   que deu certo. Ela nunca vira extração. Mas o destino ao esgotar é
 *   CONFERÊNCIA, não falha: o documento provavelmente está bom e o problema é
 *   nosso.
 *
 * - RECUSA_DE_CONTEUDO não é retentável e não é falha. Modelos ocasionalmente
 *   recusam analisar documento de identidade por política própria; repetir
 *   gasta dinheiro para receber a mesma recusa. O caminho certo é o humano —
 *   que já existe.
 */

import type { EstadoDocumento } from './estado.js';

export const CATEGORIAS_DE_ERRO = [
  'TIMEOUT',
  'LIMITE_TAXA',
  'INDISPONIVEL',
  'ERRO_FORNECEDOR',
  'SCHEMA_INVALIDO',
  'REQUISICAO_INVALIDA',
  'RECUSA_DE_CONTEUDO',
] as const;

export type CategoriaDeErro = (typeof CATEGORIAS_DE_ERRO)[number];

interface PoliticaDoErro {
  readonly retentavel: boolean;
  /** Total de execuções, incluindo a primeira. */
  readonly maximoDeTentativas: number;
  readonly destinoAoEsgotar: EstadoDocumento;
}

const POLITICA: Readonly<Record<CategoriaDeErro, PoliticaDoErro>> = {
  TIMEOUT: { retentavel: true, maximoDeTentativas: 3, destinoAoEsgotar: 'FALHA_PERMANENTE' },
  LIMITE_TAXA: { retentavel: true, maximoDeTentativas: 3, destinoAoEsgotar: 'FALHA_PERMANENTE' },
  INDISPONIVEL: { retentavel: true, maximoDeTentativas: 3, destinoAoEsgotar: 'FALHA_PERMANENTE' },
  ERRO_FORNECEDOR: { retentavel: true, maximoDeTentativas: 3, destinoAoEsgotar: 'FALHA_PERMANENTE' },
  // Uma única repetição: o modelo às vezes acerta o formato na segunda.
  SCHEMA_INVALIDO: {
    retentavel: true,
    maximoDeTentativas: 2,
    destinoAoEsgotar: 'AGUARDANDO_CONFERENCIA',
  },
  // Bug nosso. Repetir só repete o bug.
  REQUISICAO_INVALIDA: {
    retentavel: false,
    maximoDeTentativas: 1,
    destinoAoEsgotar: 'FALHA_PERMANENTE',
  },
  RECUSA_DE_CONTEUDO: {
    retentavel: false,
    maximoDeTentativas: 1,
    destinoAoEsgotar: 'AGUARDANDO_CONFERENCIA',
  },
};

export function ehRetentavel(categoria: CategoriaDeErro): boolean {
  return POLITICA[categoria].retentavel;
}

export function maximoDeTentativas(categoria: CategoriaDeErro): number {
  return POLITICA[categoria].maximoDeTentativas;
}

export function destinoAoEsgotar(categoria: CategoriaDeErro): EstadoDocumento {
  return POLITICA[categoria].destinoAoEsgotar;
}

export function deveTentarDeNovo(categoria: CategoriaDeErro, tentativasFeitas: number): boolean {
  return ehRetentavel(categoria) && tentativasFeitas < maximoDeTentativas(categoria);
}

/**
 * Erro do fornecedor traduzido para a linguagem do domínio. Nada do SDK
 * atravessa a porta (ADR-004): o adaptador traduz e lança isto.
 */
export class ErroDoExtrator extends Error {
  readonly categoria: CategoriaDeErro;
  /** Quanto esperar, quando o próprio fornecedor disser (`Retry-After`). */
  readonly esperarMs: number | null;

  constructor(categoria: CategoriaDeErro, mensagem: string, esperarMs: number | null = null) {
    super(mensagem);
    this.name = 'ErroDoExtrator';
    this.categoria = categoria;
    this.esperarMs = esperarMs;
  }
}

/**
 * Backoff exponencial com jitter, calculado a partir do número de tentativas
 * já feitas. Base 2 s, fator 4, teto de 60 s.
 *
 * O jitter é obrigatório, não decorativo: sem ele, N workers que falharam
 * juntos (fornecedor fora do ar) voltam exatamente juntos e martelam o
 * fornecedor no momento em que ele tenta se recuperar.
 *
 * `sorteio` entra por parâmetro porque o domínio é determinístico — o que
 * também torna esta função testável sem intermitência (AGENTS.md §3).
 */
export function atrasoDoBackoffMs(
  tentativasFeitas: number,
  sorteio: number,
  tetoMs = 60_000,
): number {
  const base = 2_000 * Math.pow(4, Math.max(0, tentativasFeitas - 1));
  const limitado = Math.min(base, tetoMs);
  const jitter = 1 + Math.min(Math.max(sorteio, 0), 1) * 0.5;
  return Math.round(Math.min(limitado * jitter, tetoMs));
}
