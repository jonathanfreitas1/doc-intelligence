/**
 * O extrator dublê (ADR-004, docs/15 §15.6).
 *
 * É código de produção, não de teste: o MVP roda com ele, por autorização
 * explícita do enunciado ("o modelo de IA pode ser um dublê"). Por isso vive em
 * `src/infrastructure/`, e não em `testes/`.
 *
 * Três propriedades importam mais que a verossimilhança das respostas:
 *
 *  1. **Determinístico por hash de entrada** — o mesmo arquivo produz sempre a
 *     mesma resposta. Sem isso os testes ficam intermitentes, e uma suíte em
 *     que ninguém confia é pior que nenhuma.
 *  2. **Sabe falhar de todas as maneiras** que o fornecedor real falha.
 *  3. **Conta as chamadas**, para que os testes possam PROVAR que a
 *     deduplicação e a guarda de idempotência não gastaram dinheiro (CA2).
 */

import { ErroDoExtrator } from '../../domain/erros.js';
import { CATALOGO, TIPOS_CONHECIDOS } from '../../domain/tipo-documento.js';
import type { TipoConhecido, TipoDocumento } from '../../domain/tipo-documento.js';
import type {
  ArquivoParaAnalise,
  ContextoDeExecucao,
  ExtratorDeDocumento,
  IdentificacaoDaChamada,
  MetadadosDaChamada,
  ResultadoClassificacao,
  ResultadoExtracao,
} from '../../ports/extrator-de-documento.js';
import type { CatalogoDePrompts } from './catalogo-de-prompts.js';
import type { Cenario } from './cenarios.js';
import { COMPORTAMENTOS } from './cenarios.js';

const FORNECEDOR = 'mock';
const MODELO = 'mock-extrator@1.0.0';

/**
 * Valores obviamente fictícios. O enunciado proíbe dado real de pessoa física,
 * e um dublê que devolvesse nomes plausíveis acabaria copiado para uma fixture
 * e daí para algum lugar indevido.
 */
const VALORES_FICTICIOS: Readonly<Record<string, string>> = {
  nome: 'FULANO DE TAL (FICTICIO)',
  nomeTrabalhador: 'FULANO DE TAL (FICTICIO)',
  titular: 'FULANA DE TAL (FICTICIA)',
  paciente: 'FULANA DE TAL (FICTICIA)',
  outorgante: 'FULANO DE TAL (FICTICIO)',
  outorgado: 'ESCRITORIO FICTICIO ADVOGADOS',
  partes: 'PARTE A FICTICIA e PARTE B FICTICIA',
  profissional: 'DRA. FICTICIA EXEMPLO',
  empregador: 'EMPRESA FICTICIA LTDA',
  filiacao: 'PAI FICTICIO e MAE FICTICIA',
  numeroDocumento: '00.000.000-0',
  numero: '0000000',
  serie: '0000',
  cpf: '00000000000',
  cpfOutorgante: '00000000000',
  cep: '00000000',
  logradouro: 'RUA FICTICIA, 000',
  municipio: 'CIDADE FICTICIA',
  uf: 'RN',
  orgaoEmissor: 'SSP/RN',
  registroProfissional: 'CRM/RN 00000',
  especialidade: 'ESPECIALIDADE FICTICIA',
  competencia: '2026-07',
  dataNascimento: '1990-01-01',
  dataEmissao: '2026-07-15',
  dataOutorga: '2026-07-15',
  dataAssinatura: '2026-07-15',
  finalidade: 'FINALIDADE FICTICIA PARA TESTE',
  objeto: 'OBJETO FICTICIO PARA TESTE',
  salarioBruto: '1000.00',
  salarioLiquido: '900.00',
  valor: '1000.00',
};

export interface OpcoesDoMock {
  readonly cenario: Cenario;
  readonly catalogo: CatalogoDePrompts;
  /** Fixa o tipo devolvido pela classificação, em vez de derivá-lo do hash. */
  readonly tipoForcado?: TipoDocumento;
}

export class ExtratorMock implements ExtratorDeDocumento {
  readonly #opcoes: OpcoesDoMock;
  /** Falhas já simuladas por documento, para o cenário de retry que se recupera. */
  readonly #falhasPorDocumento = new Map<string, number>();

  #chamadas = 0;

  constructor(opcoes: OpcoesDoMock) {
    this.#opcoes = opcoes;
  }

  /** Quantas vezes o "fornecedor" foi acionado. É o que prova CA2 e CA16. */
  get chamadas(): number {
    return this.#chamadas;
  }

  identificar(etapa: 'CLASSIFICACAO'): IdentificacaoDaChamada;
  identificar(etapa: 'EXTRACAO', tipo: TipoConhecido): IdentificacaoDaChamada;
  identificar(etapa: 'CLASSIFICACAO' | 'EXTRACAO', tipo?: TipoConhecido): IdentificacaoDaChamada {
    const prompt =
      etapa === 'CLASSIFICACAO'
        ? this.#opcoes.catalogo.paraClassificacao()
        : this.#opcoes.catalogo.paraExtracao(tipo as TipoConhecido);

    return {
      fornecedor: FORNECEDOR,
      modelo: MODELO,
      promptId: prompt.id,
      promptHash: prompt.hash,
      schemaVersao: this.#opcoes.catalogo.versaoDoSchema(),
    };
  }

  zerarContador(): void {
    this.#chamadas = 0;
    this.#falhasPorDocumento.clear();
  }

  async classificar(
    arquivo: ArquivoParaAnalise,
    contexto: ContextoDeExecucao,
  ): Promise<ResultadoClassificacao> {
    const prompt = this.#opcoes.catalogo.paraClassificacao();
    const inicio = Date.now();

    await this.#simular(arquivo, contexto);

    const tipo = this.#opcoes.tipoForcado ?? this.#tipoDerivadoDoHash(arquivo.hashConteudo);
    const comportamento = COMPORTAMENTOS[this.#opcoes.cenario];

    return {
      tipo,
      confianca: comportamento.confiancaForcada ?? 0.96,
      metadados: this.#metadados(prompt.id, prompt.hash, Date.now() - inicio, 900),
    };
  }

  async extrair(
    arquivo: ArquivoParaAnalise,
    tipo: TipoConhecido,
    contexto: ContextoDeExecucao,
  ): Promise<ResultadoExtracao> {
    const prompt = this.#opcoes.catalogo.paraExtracao(tipo);
    const inicio = Date.now();

    await this.#simular(arquivo, contexto);

    const comportamento = COMPORTAMENTOS[this.#opcoes.cenario];
    const spec = CATALOGO[tipo];
    const campos: Record<string, string | null> = {};
    const confiancaPorCampo: Record<string, number> = {};

    for (const campo of [...spec.camposObrigatorios, ...spec.camposOpcionais]) {
      campos[campo] = VALORES_FICTICIOS[campo] ?? `VALOR-FICTICIO-${campo.toUpperCase()}`;
      confiancaPorCampo[campo] = comportamento.confiancaForcada ?? 0.93;
    }

    return {
      campos,
      confiancaPorCampo,
      metadados: this.#metadados(prompt.id, prompt.hash, Date.now() - inicio, 1_400),
    };
  }

  /** Latência, aborto e falha — a parte do dublê que realmente importa. */
  async #simular(arquivo: ArquivoParaAnalise, contexto: ContextoDeExecucao): Promise<void> {
    this.#chamadas += 1;
    const comportamento = COMPORTAMENTOS[this.#opcoes.cenario];

    await this.#dormir(comportamento.latenciaMs, contexto.sinalDeAborto);

    if (comportamento.erro === null) return;

    const jaFalhou = this.#falhasPorDocumento.get(arquivo.hashConteudo) ?? 0;
    if (jaFalhou >= comportamento.falharNasPrimeiras) return;

    this.#falhasPorDocumento.set(arquivo.hashConteudo, jaFalhou + 1);
    throw new ErroDoExtrator(
      comportamento.erro,
      `cenário "${this.#opcoes.cenario}" simulou ${comportamento.erro}`,
      comportamento.erro === 'LIMITE_TAXA' ? 1_000 : null,
    );
  }

  /**
   * Espera respeitando o sinal de aborto. Um dublê que ignorasse o sinal
   * esconderia exatamente o defeito que o timeout existe para evitar: uma
   * chamada que continua correndo depois de o prazo estourar.
   */
  #dormir(ms: number, sinal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (sinal.aborted) {
        reject(new ErroDoExtrator('TIMEOUT', 'prazo estourado antes da chamada'));
        return;
      }

      const temporizador = setTimeout(() => {
        sinal.removeEventListener('abort', aoAbortar);
        resolve();
      }, ms);

      function aoAbortar(): void {
        clearTimeout(temporizador);
        reject(new ErroDoExtrator('TIMEOUT', 'prazo estourado durante a chamada'));
      }

      sinal.addEventListener('abort', aoAbortar, { once: true });
    });
  }

  /** Mesmo arquivo, mesmo tipo — sempre. */
  #tipoDerivadoDoHash(hash: string): TipoConhecido {
    const soma = [...hash.slice(0, 8)].reduce((acc, c) => acc + Number.parseInt(c, 16), 0);
    const indice = soma % TIPOS_CONHECIDOS.length;
    return TIPOS_CONHECIDOS[indice] ?? 'COMPROVANTE_RESIDENCIA';
  }

  #metadados(
    promptId: string,
    promptHash: string,
    duracaoMs: number,
    tokensEntrada: number,
  ): MetadadosDaChamada {
    return {
      fornecedor: FORNECEDOR,
      modeloSolicitado: MODELO,
      modeloReportado: MODELO,
      promptId,
      promptHash,
      schemaVersao: this.#opcoes.catalogo.versaoDoSchema(),
      duracaoMs,
      tokensEntrada,
      tokensSaida: 120,
      // Custo fictício, mas presente: sem ele, a contabilidade de custo não
      // seria exercitada antes de existir fornecedor real.
      custoEstimadoMicros: 4_500,
    };
  }
}
