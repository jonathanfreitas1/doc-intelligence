/**
 * Carrega os prompts do repositório e calcula seus hashes.
 *
 * Roda no BOOT, não na primeira requisição: um prompt faltando derruba o
 * processo na inicialização, e não às 9h05 do pico (docs/08 §8.7).
 *
 * O índice de versões mora aqui, em `src/`, enquanto os textos ficam em
 * `prompts/` na raiz — divergência D-003. Os textos precisam estar visíveis
 * para quem revisa o pull request; enterrá-los na árvore de código esconderia
 * justamente o que o ADR-006 quer expor.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { TipoConhecido } from '../../domain/tipo-documento.js';
import { TIPOS_CONHECIDOS } from '../../domain/tipo-documento.js';

export interface PromptCarregado {
  /** `{tipo}@v{n}` — o que gravamos como `prompt_id` na tentativa. */
  readonly id: string;
  /** Diz o que rodou de fato, e pega a edição sem bump de versão (RNF-69). */
  readonly hash: string;
  readonly texto: string;
}

/**
 * Qual versão está em uso, por tipo. Mudar aqui é a ação deliberada de ativar
 * uma versão nova — e é uma linha de diff no pull request.
 */
const VERSAO_EM_USO: Readonly<Record<'classificacao' | TipoConhecido, number>> = {
  classificacao: 1,
  IDENTIDADE: 1,
  COMPROVANTE_RESIDENCIA: 1,
  CONTRACHEQUE: 1,
  CARTEIRA_TRABALHO: 1,
  LAUDO: 1,
  PROCURACAO: 1,
  CONTRATO: 1,
};

/** `COMPROVANTE_RESIDENCIA` → `comprovante-residencia` */
function pastaDe(chave: string): string {
  return chave.toLowerCase().replaceAll('_', '-');
}

/**
 * `src/infrastructure/extrator` e `dist/infrastructure/extrator` estão à mesma
 * profundidade, então o mesmo caminho relativo serve para rodar via `tsx` e
 * para o build.
 */
function raizPadrao(): string {
  return join(import.meta.dirname, '..', '..', '..', 'prompts');
}

export class CatalogoDePrompts {
  readonly #prompts: ReadonlyMap<string, PromptCarregado>;
  readonly #versaoDoSchema = 1;

  private constructor(prompts: ReadonlyMap<string, PromptCarregado>) {
    this.#prompts = prompts;
  }

  static carregar(raizDosPrompts: string = raizPadrao()): CatalogoDePrompts {
    const prompts = new Map<string, PromptCarregado>();

    for (const chave of ['classificacao', ...TIPOS_CONHECIDOS] as const) {
      const versao = VERSAO_EM_USO[chave];
      const caminho = join(raizDosPrompts, pastaDe(chave), `v${versao}.md`);

      let texto: string;
      try {
        texto = readFileSync(caminho, 'utf8');
      } catch {
        throw new Error(
          `Prompt não encontrado: ${caminho}. ` +
            'O catálogo é carregado na inicialização de propósito — o processo ' +
            'se recusa a subir sem os prompts que diz usar.',
        );
      }

      if (texto.trim().length === 0) {
        throw new Error(`Prompt vazio: ${caminho}`);
      }

      prompts.set(chave, {
        id: `${pastaDe(chave)}@v${versao}`,
        hash: createHash('sha256').update(texto).digest('hex'),
        texto,
      });
    }

    return new CatalogoDePrompts(prompts);
  }

  paraClassificacao(): PromptCarregado {
    return this.#obrigatorio('classificacao');
  }

  paraExtracao(tipo: TipoConhecido): PromptCarregado {
    return this.#obrigatorio(tipo);
  }

  /**
   * Versão do formato de SAÍDA, separada da versão do prompt (RNF-71): mudar a
   * redação e mudar o contrato de resposta são eventos diferentes, com
   * consequências diferentes.
   */
  versaoDoSchema(): number {
    return this.#versaoDoSchema;
  }

  #obrigatorio(chave: string): PromptCarregado {
    const prompt = this.#prompts.get(chave);
    if (prompt === undefined) throw new Error(`Prompt não carregado: ${chave}`);
    return prompt;
  }
}
