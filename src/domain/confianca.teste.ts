import { describe, expect, it } from 'vitest';

import {
  confiancaMinimaDosObrigatorios,
  decidirDestino,
  podeEnviarParaIA,
} from './confianca.js';
import type { EntradaDaDecisao } from './confianca.js';

/**
 * COMPROVANTE_RESIDENCIA: obrigatórios `titular` e `logradouro`,
 * limiar de classificação 0,85 e de campo 0,80.
 */
function comprovanteValido(ajustes: Partial<EntradaDaDecisao> = {}): EntradaDaDecisao {
  return {
    tipo: 'COMPROVANTE_RESIDENCIA',
    confiancaDaClassificacao: 0.96,
    campos: { titular: 'Fulana de Tal', logradouro: 'Rua Inventada, 128', cep: '59600-000' },
    confiancaPorCampo: { titular: 0.94, logradouro: 0.91, cep: 0.98 },
    ...ajustes,
  };
}

describe('política de confiança (RF-M9)', () => {
  it('aprova automaticamente quando tudo está acima do limiar', () => {
    const decisao = decidirDestino(comprovanteValido());
    expect(decisao.destino).toBe('AUTOMATICO');
    expect(decisao.motivo).toBeNull();
    expect(decisao.camposEmDuvida).toEqual([]);
  });

  describe('as quatro condições que mandam para conferência, isoladamente', () => {
    it('1. tipo desconhecido nunca é aprovado sozinho', () => {
      const decisao = decidirDestino(comprovanteValido({ tipo: 'DESCONHECIDO' }));
      expect(decisao.destino).toBe('CONFERENCIA');
      expect(decisao.motivo).toBe('TIPO_DESCONHECIDO');
    });

    it('2. confiança da classificação abaixo do limiar do tipo', () => {
      const decisao = decidirDestino(comprovanteValido({ confiancaDaClassificacao: 0.84 }));
      expect(decisao.destino).toBe('CONFERENCIA');
      expect(decisao.motivo).toBe('CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR');
    });

    it('3. campo obrigatório ausente, mesmo com confiança alta em tudo', () => {
      const decisao = decidirDestino(
        comprovanteValido({
          campos: { titular: 'Fulana de Tal', logradouro: null },
          confiancaPorCampo: { titular: 0.99, logradouro: 0.99 },
        }),
      );
      expect(decisao.destino).toBe('CONFERENCIA');
      expect(decisao.motivo).toBe('CAMPO_OBRIGATORIO_AUSENTE');
      expect(decisao.camposEmDuvida).toEqual(['logradouro']);
    });

    it('4. confiança de campo obrigatório abaixo do limiar', () => {
      const decisao = decidirDestino(
        comprovanteValido({ confiancaPorCampo: { titular: 0.94, logradouro: 0.42 } }),
      );
      expect(decisao.destino).toBe('CONFERENCIA');
      expect(decisao.motivo).toBe('CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR');
      expect(decisao.camposEmDuvida).toEqual(['logradouro']);
    });
  });

  describe('detalhes que decidem casos reais', () => {
    it('trata string vazia e espaços como ausência, não como valor', () => {
      for (const vazio of ['', '   ']) {
        const decisao = decidirDestino(
          comprovanteValido({ campos: { titular: vazio, logradouro: 'Rua Inventada, 128' } }),
        );
        expect(decisao.motivo).toBe('CAMPO_OBRIGATORIO_AUSENTE');
      }
    });

    it('trata confiança não reportada como zero: campo sem confiança não é confiável', () => {
      const decisao = decidirDestino(comprovanteValido({ confiancaPorCampo: { titular: 0.94 } }));
      expect(decisao.destino).toBe('CONFERENCIA');
      expect(decisao.motivo).toBe('CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR');
      expect(decisao.camposEmDuvida).toEqual(['logradouro']);
    });

    it('ignora a confiança de campos opcionais', () => {
      const decisao = decidirDestino(
        comprovanteValido({ confiancaPorCampo: { titular: 0.94, logradouro: 0.91, cep: 0.05 } }),
      );
      expect(decisao.destino).toBe('AUTOMATICO');
    });

    it('aceita exatamente o limiar: a comparação é estritamente menor', () => {
      const noLimiar = decidirDestino(
        comprovanteValido({
          confiancaDaClassificacao: 0.85,
          confiancaPorCampo: { titular: 0.8, logradouro: 0.8 },
        }),
      );
      expect(noLimiar.destino).toBe('AUTOMATICO');
    });

    it('lista todos os campos em dúvida, não apenas o primeiro', () => {
      const decisao = decidirDestino(
        comprovanteValido({ confiancaPorCampo: { titular: 0.1, logradouro: 0.2 } }),
      );
      expect(decisao.camposEmDuvida).toEqual(['titular', 'logradouro']);
    });

    it('aplica limiar mais alto a IDENTIDADE do que a COMPROVANTE_RESIDENCIA', () => {
      const campos = { nome: 'Fulana de Tal', numeroDocumento: '12.345.678' };
      const confiancaPorCampo = { nome: 0.86, numeroDocumento: 0.86 };

      // 0,86 passaria num comprovante (limiar 0,80) e não passa numa identidade
      // (limiar 0,90): errar documento de identificação custa mais.
      const identidade = decidirDestino({
        tipo: 'IDENTIDADE',
        confiancaDaClassificacao: 0.95,
        campos,
        confiancaPorCampo,
      });
      expect(identidade.destino).toBe('CONFERENCIA');
      expect(identidade.motivo).toBe('CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR');
    });
  });

  describe('precedência entre motivos', () => {
    it('tipo desconhecido vence qualquer outra condição', () => {
      const decisao = decidirDestino({
        tipo: 'DESCONHECIDO',
        confiancaDaClassificacao: 0.1,
        campos: {},
        confiancaPorCampo: {},
      });
      expect(decisao.motivo).toBe('TIPO_DESCONHECIDO');
    });

    it('classificação duvidosa vence campo ausente', () => {
      // Se não confiamos no tipo, cobrar os campos daquele tipo não faz sentido.
      const decisao = decidirDestino(
        comprovanteValido({ confiancaDaClassificacao: 0.2, campos: { titular: null } }),
      );
      expect(decisao.motivo).toBe('CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR');
    });

    it('ausência vence confiança baixa: ausência é fato, confiança é estimativa', () => {
      const decisao = decidirDestino(
        comprovanteValido({
          campos: { titular: 'Fulana de Tal', logradouro: null },
          confiancaPorCampo: { titular: 0.01, logradouro: 0.01 },
        }),
      );
      expect(decisao.motivo).toBe('CAMPO_OBRIGATORIO_AUSENTE');
    });
  });
});

describe('podeEnviarParaIA (RNF-27)', () => {
  it('permite os tipos que o escritório não restringiu', () => {
    expect(podeEnviarParaIA('COMPROVANTE_RESIDENCIA')).toBe(true);
    expect(podeEnviarParaIA('LAUDO')).toBe(true);
  });

  it('permite classificar o que ainda não foi identificado', () => {
    // Não dá para respeitar a restrição de um tipo antes de saber qual é.
    // Limitação registrada em ADR-015 (alternativa B).
    expect(podeEnviarParaIA('DESCONHECIDO')).toBe(true);
  });
});

describe('confiancaMinimaDosObrigatorios', () => {
  it('devolve a menor confiança entre os campos obrigatórios', () => {
    expect(confiancaMinimaDosObrigatorios(comprovanteValido())).toBeCloseTo(0.91);
  });

  it('ignora campos opcionais mesmo quando são os piores', () => {
    const entrada = comprovanteValido({
      confiancaPorCampo: { titular: 0.94, logradouro: 0.91, cep: 0.01 },
    });
    expect(confiancaMinimaDosObrigatorios(entrada)).toBeCloseTo(0.91);
  });

  it('devolve null para tipo desconhecido, que não tem campos obrigatórios', () => {
    expect(confiancaMinimaDosObrigatorios(comprovanteValido({ tipo: 'DESCONHECIDO' }))).toBeNull();
  });
});
