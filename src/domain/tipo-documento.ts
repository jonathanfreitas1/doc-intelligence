/**
 * Os tipos de documento que o escritório recebe, os campos que interessam a
 * cada um e os limiares de confiança que decidem se o resultado pode ser
 * aceito sem um humano olhar.
 *
 * Isto é código, e não tabela de banco, por decisão registrada em ADR-006 e
 * docs/07-modelo-de-dados.md §7.9: tipos, campos e limiares são regra de
 * negócio versionada, revisada em pull request e testável. Vira tabela no dia
 * em que alguém que não é desenvolvedor precisar editá-los.
 *
 * ATENÇÃO — HIPÓTESE H2: os campos relevantes de cada tipo não foram
 * informados no enunciado. O conjunto abaixo é uma proposta a validar com o
 * escritório. Ver docs/00-hipoteses-e-perguntas.md.
 * A única exceção é IDENTIDADE, cujos campos o enunciado cita textualmente:
 * "nome, filiação, data de nascimento, número e órgão emissor".
 */

export const TIPOS_CONHECIDOS = [
  'IDENTIDADE',
  'COMPROVANTE_RESIDENCIA',
  'CONTRACHEQUE',
  'CARTEIRA_TRABALHO',
  'LAUDO',
  'PROCURACAO',
  'CONTRATO',
] as const;

export type TipoConhecido = (typeof TIPOS_CONHECIDOS)[number];

/**
 * `DESCONHECIDO` não é falha: é um resultado legítimo da classificação, e o
 * único que nunca pode ser aprovado automaticamente (RF-M6).
 */
export type TipoDocumento = TipoConhecido | 'DESCONHECIDO';

export interface EspecificacaoDeTipo {
  /** Como o tipo aparece no nome padronizado do arquivo. */
  readonly sigla: string;
  /** Sem estes campos, o resultado vai para conferência, custe o que custar. */
  readonly camposObrigatorios: readonly string[];
  readonly camposOpcionais: readonly string[];
  /** Abaixo disto, não confiamos que o tipo foi identificado corretamente. */
  readonly limiarDeClassificacao: number;
  /** Abaixo disto, não confiamos no valor de um campo obrigatório. */
  readonly limiarDeCampo: number;
  /** Campo usado como data no nome padronizado (ADR-009). */
  readonly campoDeData: string | null;
  /** Campos que compõem o nome padronizado, em ordem, depois de data e sigla. */
  readonly camposDoNome: readonly string[];
  /**
   * Quando verdadeiro, o documento nunca é enviado ao fornecedor de IA e vai
   * direto para conferência humana (RNF-27, ADR-015).
   */
  readonly proibidoEnviarParaIA: boolean;
}

/**
 * Limiares: 0,85 para classificação e 0,80 para campo são o ponto de partida.
 * São chute honesto, não ciência — a calibração real depende de dados de
 * produção, e o motivo de cada roteamento é persistido justamente para
 * permitir essa medição depois (docs/08-processamento-ia.md §8.8).
 *
 * IDENTIDADE e LAUDO usam limiar mais alto porque errar documento de
 * identificação e dado de saúde custa mais que errar um comprovante.
 */
export const CATALOGO: Readonly<Record<TipoConhecido, EspecificacaoDeTipo>> = {
  IDENTIDADE: {
    sigla: 'IDENTIDADE',
    camposObrigatorios: ['nome', 'numeroDocumento'],
    camposOpcionais: ['filiacao', 'dataNascimento', 'orgaoEmissor', 'cpf', 'dataEmissao'],
    limiarDeClassificacao: 0.9,
    limiarDeCampo: 0.9,
    campoDeData: 'dataEmissao',
    camposDoNome: ['numeroDocumento', 'nome'],
    proibidoEnviarParaIA: false,
  },
  COMPROVANTE_RESIDENCIA: {
    sigla: 'COMPROVANTE-RESIDENCIA',
    camposObrigatorios: ['titular', 'logradouro'],
    camposOpcionais: ['cep', 'municipio', 'uf', 'dataEmissao', 'cpf'],
    limiarDeClassificacao: 0.85,
    limiarDeCampo: 0.8,
    campoDeData: 'dataEmissao',
    camposDoNome: ['cpf', 'titular'],
    proibidoEnviarParaIA: false,
  },
  CONTRACHEQUE: {
    sigla: 'CONTRACHEQUE',
    camposObrigatorios: ['nomeTrabalhador', 'competencia'],
    camposOpcionais: ['cpf', 'empregador', 'salarioBruto', 'salarioLiquido'],
    limiarDeClassificacao: 0.85,
    limiarDeCampo: 0.8,
    campoDeData: null,
    camposDoNome: ['competencia', 'cpf', 'nomeTrabalhador'],
    proibidoEnviarParaIA: false,
  },
  CARTEIRA_TRABALHO: {
    sigla: 'CTPS',
    camposObrigatorios: ['nome', 'numero'],
    camposOpcionais: ['serie', 'cpf', 'dataNascimento', 'dataEmissao'],
    limiarDeClassificacao: 0.9,
    limiarDeCampo: 0.85,
    campoDeData: 'dataEmissao',
    camposDoNome: ['numero', 'nome'],
    proibidoEnviarParaIA: false,
  },
  LAUDO: {
    // Dado sobre saúde: sensível pelo art. 11 da LGPD, sob a hipótese H7.
    // O limiar mais alto reflete o custo de errar, não a dificuldade do tipo.
    sigla: 'LAUDO',
    camposObrigatorios: ['paciente', 'dataEmissao'],
    camposOpcionais: ['profissional', 'registroProfissional', 'especialidade'],
    limiarDeClassificacao: 0.9,
    limiarDeCampo: 0.9,
    campoDeData: 'dataEmissao',
    camposDoNome: ['paciente'],
    // Fica `false` porque o escritório ainda não decidiu (ADR-015, condição C5).
    // A estrutura existe e é respeitada; ligar é mudar esta linha.
    proibidoEnviarParaIA: false,
  },
  PROCURACAO: {
    sigla: 'PROCURACAO',
    camposObrigatorios: ['outorgante', 'outorgado'],
    camposOpcionais: ['dataOutorga', 'finalidade', 'cpfOutorgante'],
    limiarDeClassificacao: 0.85,
    limiarDeCampo: 0.8,
    campoDeData: 'dataOutorga',
    camposDoNome: ['outorgante'],
    proibidoEnviarParaIA: false,
  },
  CONTRATO: {
    sigla: 'CONTRATO',
    camposObrigatorios: ['partes', 'objeto'],
    camposOpcionais: ['dataAssinatura', 'valor'],
    limiarDeClassificacao: 0.85,
    limiarDeCampo: 0.8,
    campoDeData: 'dataAssinatura',
    camposDoNome: ['objeto'],
    proibidoEnviarParaIA: false,
  },
};

export function ehTipoConhecido(tipo: TipoDocumento): tipo is TipoConhecido {
  return tipo !== 'DESCONHECIDO';
}

export function especificacaoDe(tipo: TipoConhecido): EspecificacaoDeTipo {
  return CATALOGO[tipo];
}

/** Todos os campos que um tipo pode ter, obrigatórios primeiro. */
export function camposDe(tipo: TipoConhecido): readonly string[] {
  const spec = CATALOGO[tipo];
  return [...spec.camposObrigatorios, ...spec.camposOpcionais];
}
