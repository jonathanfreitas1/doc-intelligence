/**
 * Geração de identificadores como porta, pela mesma razão do `Relogio`: é
 * não-determinismo, e não-determinismo em teste produz suíte intermitente.
 *
 * A implementação de produção usa ULID — ordenável no tempo, o que dá
 * localidade de índice e paginação natural, sem expor contagem como um serial
 * faria (docs/07 §7.1).
 */
export interface GeradorDeId {
  gerar(): string;
}
