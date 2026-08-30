import { describe, expect, it } from 'vitest';

import { gerarNomePadronizado, interpretarData, normalizar } from './nome-padronizado.js';
import type { EntradaDoNome } from './nome-padronizado.js';

const REFERENCIA = new Date('2026-08-30T12:00:00Z');

function entrada(ajustes: Partial<EntradaDoNome> = {}): EntradaDoNome {
  return {
    tipo: 'COMPROVANTE_RESIDENCIA',
    campos: { titular: 'Maria Souza', cpf: '12345678909', dataEmissao: '2026-07-15' },
    dataDeReferencia: REFERENCIA,
    idDocumento: '01JD8EXAMPLE0000000000000',
    extensao: 'jpg',
    ...ajustes,
  };
}

describe('normalizar', () => {
  it('remove acentos e cedilha', () => {
    expect(normalizar('João Conceição')).toBe('JOAO-CONCEICAO');
  });

  it('troca qualquer caractere inválido por um único hífen', () => {
    expect(normalizar('Rua X, 128 — apto 3/B')).toBe('RUA-X-128-APTO-3-B');
  });

  it('não deixa hífen sobrando nas pontas', () => {
    expect(normalizar('  ...nome...  ')).toBe('NOME');
  });

  it('devolve string vazia quando não sobra nada aproveitável', () => {
    expect(normalizar('!!! ???')).toBe('');
  });
});

describe('interpretarData', () => {
  it('aceita ISO e formato brasileiro', () => {
    expect(interpretarData('2026-07-15')).toBe('2026-07-15');
    expect(interpretarData('15/07/2026')).toBe('2026-07-15');
  });

  it('recusa data impossível, que `new Date` aceitaria em silêncio', () => {
    expect(interpretarData('31/02/2026')).toBeNull();
    expect(interpretarData('2026-02-31')).toBeNull();
  });

  it('recusa o que não é data', () => {
    for (const lixo of ['', '   ', 'ontem', '15-07-26', null, undefined]) {
      expect(interpretarData(lixo)).toBeNull();
    }
  });
});

describe('gerarNomePadronizado (ADR-009)', () => {
  it('monta o nome com data, sigla e campos do tipo', () => {
    expect(gerarNomePadronizado(entrada())).toBe(
      '2026-07-15_COMPROVANTE-RESIDENCIA_12345678909_MARIA-SOUZA.jpg',
    );
  });

  it('é determinístico: mesma entrada, mesmo nome', () => {
    expect(gerarNomePadronizado(entrada())).toBe(gerarNomePadronizado(entrada()));
  });

  it('usa a data de referência quando o documento não traz data legível', () => {
    const nome = gerarNomePadronizado(
      entrada({ campos: { titular: 'Maria Souza', cpf: '12345678909', dataEmissao: 'ilegível' } }),
    );
    expect(nome.startsWith('2026-08-30_')).toBe(true);
  });

  it('marca campo ausente explicitamente, em vez de omitir em silêncio', () => {
    // Um nome que esconde a ausência do CPF gera erro de arquivamento que
    // ninguém percebe. Feio e explícito vence bonito e ambíguo.
    const nome = gerarNomePadronizado(entrada({ campos: { titular: 'Maria Souza' } }));
    expect(nome).toContain('SEM-CPF');
  });

  it('nunca devolve nome vazio: cai no id do documento', () => {
    const nome = gerarNomePadronizado(entrada({ tipo: 'DESCONHECIDO', campos: {} }));
    expect(nome).toBe('2026-08-30_DESCONHECIDO_01JD8EXAMPLE0000000000000.jpg');
  });

  it('respeita o limite de comprimento sem terminar em separador', () => {
    const nome = gerarNomePadronizado(
      entrada({ campos: { titular: 'A'.repeat(300), cpf: '9'.repeat(80) } }),
    );
    const base = nome.slice(0, nome.lastIndexOf('.'));
    expect(base.length).toBeLessThanOrEqual(120);
    expect(base.endsWith('-')).toBe(false);
    expect(base.endsWith('_')).toBe(false);
  });

  it('normaliza a extensão e recorre a .bin quando ela não presta', () => {
    expect(gerarNomePadronizado(entrada({ extensao: '.JPEG' })).endsWith('.jpeg')).toBe(true);
    expect(gerarNomePadronizado(entrada({ extensao: '' })).endsWith('.bin')).toBe(true);
    expect(gerarNomePadronizado(entrada({ extensao: '../../etc' })).endsWith('.etc')).toBe(true);
  });

  it('não deixa o nome do arquivo virar caminho', () => {
    const nome = gerarNomePadronizado(
      entrada({ campos: { titular: '../../../etc/passwd', cpf: '1' } }),
    );
    expect(nome).not.toContain('/');
    expect(nome).not.toContain('..');
  });

  it('desvia de nomes reservados do Windows', () => {
    const nome = gerarNomePadronizado({
      tipo: 'DESCONHECIDO',
      campos: {},
      dataDeReferencia: REFERENCIA,
      idDocumento: 'con',
      extensao: 'pdf',
    });
    expect(nome.slice(0, nome.lastIndexOf('.'))).not.toBe('CON');
  });

  it('usa a sigla e os campos próprios de cada tipo', () => {
    const contracheque = gerarNomePadronizado({
      tipo: 'CONTRACHEQUE',
      campos: { nomeTrabalhador: 'José da Silva', competencia: '2026-02', cpf: '12345678909' },
      dataDeReferencia: REFERENCIA,
      idDocumento: 'x',
      extensao: 'pdf',
    });
    // CONTRACHEQUE não tem campo de data: cai na data de referência.
    expect(contracheque).toBe(
      '2026-08-30_CONTRACHEQUE_2026-02_12345678909_JOSE-DA-SILVA.pdf',
    );
  });
});
