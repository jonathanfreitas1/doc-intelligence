/**
 * Log estruturado como porta.
 *
 * A assinatura é deliberadamente restritiva: `dados` aceita apenas valores
 * escalares, e não objetos arbitrários. É assim que dado pessoal vaza — alguém
 * loga o documento inteiro numa depuração e o commit passa na revisão.
 *
 * Lista de permissão, nunca de bloqueio: cada evento declara os campos que
 * emite (docs/11 §11.6, RNF-24).
 */

export type ValorRegistravel = string | number | boolean | null | undefined | readonly string[];

export interface DadosDoEvento {
  readonly [chave: string]: ValorRegistravel;
}

export type NivelDeLog = 'debug' | 'info' | 'warn' | 'error';

export interface Registrador {
  /**
   * @param evento Nome fechado do catálogo — `documento.recebido`,
   *   `provedor.timeout`. Nunca texto livre: nome de evento é consultável,
   *   frase não é.
   */
  registrar(nivel: NivelDeLog, evento: string, dados?: DadosDoEvento): void;

  /** Deriva um registrador que carrega o contexto em todos os eventos seguintes. */
  com(contexto: DadosDoEvento): Registrador;
}
