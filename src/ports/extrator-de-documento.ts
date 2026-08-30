/**
 * O fornecedor de IA, atrás de uma porta.
 *
 * Este é o requisito explícito do enunciado: a aplicação não pode ficar
 * fortemente acoplada ao fornecedor. Nada do SDK atravessa esta fronteira —
 * nem tipo, nem erro, nem constante (ADR-004).
 *
 * Três propriedades da assinatura merecem justificativa:
 *
 * 1. `metadados` é obrigatório, não opcional. Se pudesse faltar, algum
 *    adaptador não preencheria, e a rastreabilidade (RNF-36) viraria uma
 *    promessa quebrada em produção. O tipo força.
 *
 * 2. `contexto` carrega o sinal de aborto. Timeout precisa CANCELAR a conexão,
 *    não apenas rejeitar uma promessa enquanto o corpo continua baixando — a
 *    diferença entre um timeout que libera recurso e um que finge.
 *
 * 3. A porta não conhece prompt. Prompt é detalhe do adaptador; se fosse
 *    parâmetro daqui, o domínio conheceria a técnica de implementação de um
 *    fornecedor específico, e a porta deixaria de proteger.
 *
 * Erros são lançados como `ErroDoExtrator`, com categoria fechada.
 */

import type { Readable } from 'node:stream';

import type { TipoConhecido, TipoDocumento } from '../domain/tipo-documento.js';

export interface ArquivoParaAnalise {
  /**
   * Abre o conteúdo sob demanda, e pode ser chamado mais de uma vez — um fluxo
   * só se consome uma vez, e um adaptador que precise reler (converter PDF
   * página a página, por exemplo) ficaria sem saída.
   */
  readonly abrirConteudo: () => Promise<Readable>;
  readonly mimeType: string;
  readonly tamanhoBytes: number;
  /** Permite ao adaptador ser determinístico por entrada, o que os testes exigem. */
  readonly hashConteudo: string;
}

/**
 * A identidade do prompt e do modelo que SERÃO usados, conhecida antes da
 * chamada.
 *
 * Não contradiz o ADR-004: a porta continua sem receber o texto do prompt como
 * parâmetro — quem escolhe a redação é o adaptador. O que se expõe aqui é
 * apenas a procedência, e ela precisa ser conhecida ANTES porque a tentativa é
 * gravada antes da chamada (RNF-36) e porque a guarda de idempotência compara
 * exatamente esta combinação (RF-M12).
 */
export interface IdentificacaoDaChamada {
  readonly fornecedor: string;
  readonly modelo: string;
  readonly promptId: string;
  readonly promptHash: string;
  readonly schemaVersao: number;
}

export interface ContextoDeExecucao {
  readonly correlationId: string;
  readonly sinalDeAborto: AbortSignal;
  readonly prazoMs: number;
}

export interface MetadadosDaChamada {
  readonly fornecedor: string;
  readonly modeloSolicitado: string;
  /** O que o fornecedor DISSE ter usado. Nem sempre é o solicitado (RNF-65). */
  readonly modeloReportado: string | null;
  readonly promptId: string;
  /** Pega a edição feita sem subir o número da versão (RNF-69). */
  readonly promptHash: string;
  readonly schemaVersao: number;
  readonly duracaoMs: number;
  readonly tokensEntrada: number | null;
  readonly tokensSaida: number | null;
  /** Inteiro em micro-unidades da moeda. Nunca float para dinheiro. */
  readonly custoEstimadoMicros: number | null;
}

export interface ResultadoClassificacao {
  readonly tipo: TipoDocumento;
  readonly confianca: number;
  readonly metadados: MetadadosDaChamada;
}

export interface ResultadoExtracao {
  readonly campos: Readonly<Record<string, string | null>>;
  readonly confiancaPorCampo: Readonly<Record<string, number>>;
  readonly metadados: MetadadosDaChamada;
}

export interface ExtratorDeDocumento {
  /** O que será usado, sem ainda usar. Não consome cota nem custa nada. */
  identificar(etapa: 'CLASSIFICACAO'): IdentificacaoDaChamada;
  identificar(etapa: 'EXTRACAO', tipo: TipoConhecido): IdentificacaoDaChamada;

  classificar(
    arquivo: ArquivoParaAnalise,
    contexto: ContextoDeExecucao,
  ): Promise<ResultadoClassificacao>;

  extrair(
    arquivo: ArquivoParaAnalise,
    tipo: TipoConhecido,
    contexto: ContextoDeExecucao,
  ): Promise<ResultadoExtracao>;
}
