/**
 * A máquina de estados do documento.
 *
 * As transições são validadas aqui, no domínio, e não por trigger de banco:
 * regra escondida no banco é invisível para quem lê o código
 * (docs/07-modelo-de-dados.md §7.1).
 */

export const ESTADOS = [
  'RECEBIDO',
  'EM_PROCESSAMENTO',
  'PROCESSADO',
  'AGUARDANDO_CONFERENCIA',
  'CONFERIDO',
  'FALHA_PERMANENTE',
] as const;

export type EstadoDocumento = (typeof ESTADOS)[number];

/**
 * Para onde cada estado pode ir.
 *
 * Notas sobre as transições menos óbvias:
 *
 * - `PROCESSADO → EM_PROCESSAMENTO` e `FALHA_PERMANENTE → EM_PROCESSAMENTO`
 *   existem por causa do reprocessamento (RF-M13): falha permanente não é o
 *   fim da linha, é um estado visível e recuperável.
 * - `AGUARDANDO_CONFERENCIA → EM_PROCESSAMENTO` também: reprocessar um
 *   documento que caiu na fila é justamente o caminho depois de corrigir um
 *   prompt ruim.
 * - `CONFERIDO` é terminal. Depois que uma pessoa conferiu, um reprocessamento
 *   automático não toma o lugar do trabalho humano (docs/06-api.md, regra 3).
 */
const TRANSICOES: Readonly<Record<EstadoDocumento, readonly EstadoDocumento[]>> = {
  RECEBIDO: ['EM_PROCESSAMENTO'],
  EM_PROCESSAMENTO: ['PROCESSADO', 'AGUARDANDO_CONFERENCIA', 'FALHA_PERMANENTE'],
  PROCESSADO: ['EM_PROCESSAMENTO'],
  AGUARDANDO_CONFERENCIA: ['CONFERIDO', 'EM_PROCESSAMENTO'],
  CONFERIDO: [],
  FALHA_PERMANENTE: ['EM_PROCESSAMENTO'],
};

export function podeTransitar(de: EstadoDocumento, para: EstadoDocumento): boolean {
  return TRANSICOES[de].includes(para);
}

export function destinosPossiveis(de: EstadoDocumento): readonly EstadoDocumento[] {
  return TRANSICOES[de];
}

export class TransicaoInvalida extends Error {
  readonly de: EstadoDocumento;
  readonly para: EstadoDocumento;

  constructor(de: EstadoDocumento, para: EstadoDocumento) {
    super(
      `Transição inválida: ${de} → ${para}. ` +
        `A partir de ${de}, os destinos possíveis são: ${TRANSICOES[de].join(', ') || '(nenhum)'}.`,
    );
    this.name = 'TransicaoInvalida';
    this.de = de;
    this.para = para;
  }
}

/** Transita ou lança. Use quando a transição inválida for um defeito, não um caso de uso. */
export function transitar(de: EstadoDocumento, para: EstadoDocumento): EstadoDocumento {
  if (!podeTransitar(de, para)) throw new TransicaoInvalida(de, para);
  return para;
}

/** Estados em que o documento já produziu um resultado consultável. */
export function temResultado(estado: EstadoDocumento): boolean {
  return estado === 'PROCESSADO' || estado === 'AGUARDANDO_CONFERENCIA' || estado === 'CONFERIDO';
}

/** Estados a partir dos quais reprocessar faz sentido. */
export function podeReprocessar(estado: EstadoDocumento): boolean {
  return podeTransitar(estado, 'EM_PROCESSAMENTO');
}
