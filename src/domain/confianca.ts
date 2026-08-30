/**
 * A política que decide se um resultado entra como pronto ou vai para
 * conferência humana. É o coração da regra de negócio (RF-M9), e por isso mora
 * no domínio: função pura, testável exaustivamente sem banco e sem IA.
 *
 * Uma limitação que precisa estar escrita, e não escondida: a "confiança" que
 * um modelo de linguagem reporta é uma autoavaliação, não uma probabilidade
 * calibrada. Ela serve como sinal ordinal (0,4 costuma ser pior que 0,9) e não
 * como probabilidade (0,9 não significa 10% de erro).
 *
 * Daí três consequências no desenho, todas visíveis abaixo:
 *   1. o limiar é por tipo, não global — a calibração varia e só se descobre
 *      medindo;
 *   2. campo obrigatório AUSENTE manda para conferência independentemente de
 *      confiança, porque ausência é um fato, não uma estimativa, e é o sinal
 *      mais confiável que temos;
 *   3. o motivo é devolvido junto com a decisão e persistido, para permitir
 *      medir depois onde o limiar erra.
 *
 * Ver docs/08-processamento-ia.md §8.8 e docs/00-hipoteses-e-perguntas.md (Q1).
 */

import type { TipoDocumento } from './tipo-documento.js';
import { CATALOGO, ehTipoConhecido } from './tipo-documento.js';

export type DestinoDeRoteamento = 'AUTOMATICO' | 'CONFERENCIA';

export type MotivoDeRoteamento =
  | 'TIPO_DESCONHECIDO'
  | 'TIPO_NAO_PROCESSAVEL_POR_IA'
  | 'CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR'
  | 'CAMPO_OBRIGATORIO_AUSENTE'
  | 'CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR'
  | 'FALHA_DE_PROCESSAMENTO';

export interface EntradaDaDecisao {
  readonly tipo: TipoDocumento;
  readonly confiancaDaClassificacao: number;
  /** Valor por campo. `null` ou ausente significa que o modelo não extraiu. */
  readonly campos: Readonly<Record<string, string | null | undefined>>;
  readonly confiancaPorCampo: Readonly<Record<string, number | undefined>>;
}

export interface Decisao {
  readonly destino: DestinoDeRoteamento;
  readonly motivo: MotivoDeRoteamento | null;
  /** Nomes dos campos que motivaram a conferência. Nunca os valores. */
  readonly camposEmDuvida: readonly string[];
}

const APROVADO: Decisao = { destino: 'AUTOMATICO', motivo: null, camposEmDuvida: [] };

function paraConferencia(
  motivo: MotivoDeRoteamento,
  camposEmDuvida: readonly string[] = [],
): Decisao {
  return { destino: 'CONFERENCIA', motivo, camposEmDuvida };
}

function estaAusente(valor: string | null | undefined): boolean {
  return valor === null || valor === undefined || valor.trim() === '';
}

/**
 * Verdadeiro quando o tipo não pode sequer ser enviado ao fornecedor externo
 * (RNF-27). Consultado ANTES da chamada paga, não depois — é o que faz o
 * critério de aceite CA16 poder provar que o fornecedor não foi chamado.
 */
export function podeEnviarParaIA(tipo: TipoDocumento): boolean {
  if (!ehTipoConhecido(tipo)) return true; // ainda não sabemos o que é: classificar é permitido
  return !CATALOGO[tipo].proibidoEnviarParaIA;
}

export function decidirDestino(entrada: EntradaDaDecisao): Decisao {
  // 1. Não sabemos o que é. Nunca aprova sozinho.
  if (!ehTipoConhecido(entrada.tipo)) {
    return paraConferencia('TIPO_DESCONHECIDO');
  }

  const spec = CATALOGO[entrada.tipo];

  // 2. Tipo que o escritório decidiu não enviar para o fornecedor externo.
  if (spec.proibidoEnviarParaIA) {
    return paraConferencia('TIPO_NAO_PROCESSAVEL_POR_IA');
  }

  // 3. Não confiamos na identificação do tipo. Extrair campos do tipo errado
  //    produz dado errado com aparência de dado certo.
  if (entrada.confiancaDaClassificacao < spec.limiarDeClassificacao) {
    return paraConferencia('CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR');
  }

  // 4. Ausência é fato, não estimativa — e por isso é verificada antes da
  //    confiança, e independentemente dela.
  const ausentes = spec.camposObrigatorios.filter((campo) => estaAusente(entrada.campos[campo]));
  if (ausentes.length > 0) {
    return paraConferencia('CAMPO_OBRIGATORIO_AUSENTE', ausentes);
  }

  // 5. Campos obrigatórios presentes, mas com confiança insuficiente.
  //    Confiança ausente é tratada como zero: um campo sem confiança reportada
  //    não é um campo confiável.
  const duvidosos = spec.camposObrigatorios.filter(
    (campo) => (entrada.confiancaPorCampo[campo] ?? 0) < spec.limiarDeCampo,
  );
  if (duvidosos.length > 0) {
    return paraConferencia('CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR', duvidosos);
  }

  return APROVADO;
}

/**
 * A menor confiança entre os campos obrigatórios. Denormalizada em
 * `documento.confianca_minima_campos` porque é o que a listagem ordena e
 * filtra, e recalcular a partir do JSONB a cada consulta seria caro
 * (docs/07-modelo-de-dados.md §7.1).
 */
export function confiancaMinimaDosObrigatorios(entrada: EntradaDaDecisao): number | null {
  if (!ehTipoConhecido(entrada.tipo)) return null;
  const obrigatorios = CATALOGO[entrada.tipo].camposObrigatorios;
  if (obrigatorios.length === 0) return null;
  return Math.min(...obrigatorios.map((campo) => entrada.confiancaPorCampo[campo] ?? 0));
}
