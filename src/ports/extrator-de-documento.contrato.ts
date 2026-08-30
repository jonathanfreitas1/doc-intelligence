/**
 * Suíte de CONTRATO da porta `ExtratorDeDocumento`.
 *
 * Roda contra QUALQUER implementação. Hoje só existe o mock; quando o
 * adaptador real for escrito, ele passa por esta mesma suíte sem uma linha
 * nova. É isto que transforma "a porta protege a aplicação do fornecedor"
 * (ADR-004) de afirmação em teste.
 *
 * Não é um arquivo `.teste.ts`: é a suíte, exportada como função, e cada
 * adaptador tem um arquivo de teste que a invoca.
 */

import { Readable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { CATEGORIAS_DE_ERRO, ErroDoExtrator } from '../domain/erros.js';
import type { CategoriaDeErro } from '../domain/erros.js';
import type { ArquivoParaAnalise, ExtratorDeDocumento } from './extrator-de-documento.js';

export interface FabricaDeExtrator {
  /** Cria um extrator que se comporta conforme o cenário pedido. */
  (cenario: 'sucesso' | 'erro' | 'demora'): ExtratorDeDocumento;
}

function arquivoDeTeste(hash = 'a'.repeat(64)): ArquivoParaAnalise {
  return {
    abrirConteudo: async () => Readable.from([Buffer.from('conteudo ficticio')]),
    mimeType: 'image/jpeg',
    tamanhoBytes: 17,
    hashConteudo: hash,
  };
}

function contexto(sinal: AbortSignal, prazoMs = 5_000) {
  return { correlationId: 'corr-contrato', sinalDeAborto: sinal, prazoMs };
}

export function verificarContratoDoExtrator(nome: string, criar: FabricaDeExtrator): void {
  describe(`contrato de ExtratorDeDocumento — ${nome}`, () => {
    describe('identificação antes da chamada', () => {
      it('informa fornecedor, modelo, prompt e schema sem chamar nada', () => {
        const extrator = criar('sucesso');
        const id = extrator.identificar('CLASSIFICACAO');

        expect(id.fornecedor).toBeTruthy();
        expect(id.modelo).toBeTruthy();
        expect(id.promptId).toBeTruthy();
        // O hash é o que pega a edição sem bump de versão (RNF-69).
        expect(id.promptHash).toMatch(/^[0-9a-f]{64}$/);
        expect(id.schemaVersao).toBeGreaterThan(0);
      });

      it('usa prompts diferentes para classificar e para extrair', () => {
        // Prompt por tipo é o que limita o raio de dano quando um prompt muda
        // (ADR-005): sem isso, mexer em contracheque arriscaria identidade.
        const extrator = criar('sucesso');
        const classificacao = extrator.identificar('CLASSIFICACAO');
        const extracao = extrator.identificar('EXTRACAO', 'CONTRACHEQUE');

        expect(extracao.promptId).not.toBe(classificacao.promptId);
        expect(extracao.promptHash).not.toBe(classificacao.promptHash);
      });

      it('usa prompts diferentes para tipos diferentes', () => {
        const extrator = criar('sucesso');
        expect(extrator.identificar('EXTRACAO', 'LAUDO').promptId).not.toBe(
          extrator.identificar('EXTRACAO', 'IDENTIDADE').promptId,
        );
      });
    });

    describe('resultado', () => {
      it('classifica devolvendo tipo e confiança na faixa [0,1]', async () => {
        const extrator = criar('sucesso');
        const r = await extrator.classificar(arquivoDeTeste(), contexto(new AbortController().signal));

        expect(r.tipo).toBeTruthy();
        expect(r.confianca).toBeGreaterThanOrEqual(0);
        expect(r.confianca).toBeLessThanOrEqual(1);
      });

      it('extrai devolvendo confiança para cada campo presente', async () => {
        const extrator = criar('sucesso');
        const r = await extrator.extrair(
          arquivoDeTeste(),
          'COMPROVANTE_RESIDENCIA',
          contexto(new AbortController().signal),
        );

        for (const campo of Object.keys(r.campos)) {
          expect(r.confiancaPorCampo[campo]).toBeGreaterThanOrEqual(0);
          expect(r.confiancaPorCampo[campo]).toBeLessThanOrEqual(1);
        }
      });

      it('nunca extrai campo que não pertence ao tipo pedido', async () => {
        const extrator = criar('sucesso');
        const r = await extrator.extrair(
          arquivoDeTeste(),
          'CONTRATO',
          contexto(new AbortController().signal),
        );
        // `competencia` é de contracheque; não pode aparecer num contrato.
        expect(Object.keys(r.campos)).not.toContain('competencia');
      });

      it('preenche os metadados obrigatórios em toda chamada', async () => {
        // Se metadados fossem opcionais, algum adaptador não preencheria, e a
        // rastreabilidade (RNF-36) viraria promessa quebrada em produção.
        const extrator = criar('sucesso');
        const r = await extrator.classificar(arquivoDeTeste(), contexto(new AbortController().signal));
        const m = r.metadados;

        expect(m.fornecedor).toBeTruthy();
        expect(m.modeloSolicitado).toBeTruthy();
        expect(m.promptId).toBeTruthy();
        expect(m.promptHash).toMatch(/^[0-9a-f]{64}$/);
        expect(m.schemaVersao).toBeGreaterThan(0);
        expect(m.duracaoMs).toBeGreaterThanOrEqual(0);
      });

      it('é determinístico: mesma entrada, mesma resposta', async () => {
        // Sem isso, os testes ficam intermitentes — e uma suíte em que ninguém
        // confia é pior que nenhuma.
        const extrator = criar('sucesso');
        const sinal = new AbortController().signal;
        const a = await extrator.classificar(arquivoDeTeste('b'.repeat(64)), contexto(sinal));
        const b = await extrator.classificar(arquivoDeTeste('b'.repeat(64)), contexto(sinal));

        expect(a.tipo).toBe(b.tipo);
        expect(a.confianca).toBe(b.confianca);
      });
    });

    describe('erros', () => {
      it('lança ErroDoExtrator com categoria do domínio, nunca erro de biblioteca', async () => {
        // Nada do SDK atravessa a porta: nem tipo, nem erro, nem constante.
        const extrator = criar('erro');

        await expect(
          extrator.classificar(arquivoDeTeste(), contexto(new AbortController().signal)),
        ).rejects.toBeInstanceOf(ErroDoExtrator);
      });

      it('usa uma categoria conhecida', async () => {
        const extrator = criar('erro');
        try {
          await extrator.classificar(arquivoDeTeste(), contexto(new AbortController().signal));
          expect.unreachable('deveria ter lançado');
        } catch (erro) {
          const categoria = (erro as ErroDoExtrator).categoria;
          expect(CATEGORIAS_DE_ERRO).toContain<CategoriaDeErro>(categoria);
        }
      });
    });

    describe('timeout', () => {
      it('aborta quando o sinal dispara, em vez de seguir rodando', async () => {
        // Um timeout que só rejeita a promessa deixaria a requisição correndo,
        // consumindo socket e possivelmente sendo cobrada (docs/08 §8.3).
        const extrator = criar('demora');
        const controlador = new AbortController();
        const promessa = extrator.classificar(arquivoDeTeste(), contexto(controlador.signal, 50));

        setTimeout(() => controlador.abort(), 20);

        await expect(promessa).rejects.toMatchObject({ categoria: 'TIMEOUT' });
      });

      it('recusa de imediato se o sinal já estiver abortado', async () => {
        const extrator = criar('demora');
        const controlador = new AbortController();
        controlador.abort();

        await expect(
          extrator.classificar(arquivoDeTeste(), contexto(controlador.signal, 50)),
        ).rejects.toMatchObject({ categoria: 'TIMEOUT' });
      });
    });
  });
}
