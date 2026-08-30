import { describe, expect, it } from 'vitest';

import {
  CATEGORIAS_DE_ERRO,
  ErroDoExtrator,
  atrasoDoBackoffMs,
  destinoAoEsgotar,
  deveTentarDeNovo,
  ehRetentavel,
  maximoDeTentativas,
} from './erros.js';

describe('categorias de erro (ADR-016)', () => {
  it('retenta apenas o que é transitório', () => {
    expect(ehRetentavel('TIMEOUT')).toBe(true);
    expect(ehRetentavel('LIMITE_TAXA')).toBe(true);
    expect(ehRetentavel('INDISPONIVEL')).toBe(true);
    expect(ehRetentavel('ERRO_FORNECEDOR')).toBe(true);
  });

  it('não retenta erro que é bug nosso: repetir só repete o bug', () => {
    expect(ehRetentavel('REQUISICAO_INVALIDA')).toBe(false);
  });

  it('não retenta recusa de conteúdo: repetir paga para receber a mesma recusa', () => {
    expect(ehRetentavel('RECUSA_DE_CONTEUDO')).toBe(false);
  });

  it('dá ao schema inválido uma única repetição', () => {
    // O modelo às vezes acerta o formato na segunda; na terceira, não vai acertar.
    expect(ehRetentavel('SCHEMA_INVALIDO')).toBe(true);
    expect(maximoDeTentativas('SCHEMA_INVALIDO')).toBe(2);
  });

  it('manda para conferência, e não para falha, quando o problema é nosso', () => {
    // O documento provavelmente está bom: quem falhou fomos nós.
    expect(destinoAoEsgotar('SCHEMA_INVALIDO')).toBe('AGUARDANDO_CONFERENCIA');
    expect(destinoAoEsgotar('RECUSA_DE_CONTEUDO')).toBe('AGUARDANDO_CONFERENCIA');
  });

  it('manda para falha permanente quando o problema é do fornecedor', () => {
    expect(destinoAoEsgotar('TIMEOUT')).toBe('FALHA_PERMANENTE');
    expect(destinoAoEsgotar('INDISPONIVEL')).toBe('FALHA_PERMANENTE');
  });

  it('limita as tentativas em 3 para erro transitório (RNF-57)', () => {
    expect(maximoDeTentativas('INDISPONIVEL')).toBe(3);
  });

  it('tem política definida para toda categoria — nenhuma cai no vazio', () => {
    for (const categoria of CATEGORIAS_DE_ERRO) {
      expect(maximoDeTentativas(categoria)).toBeGreaterThanOrEqual(1);
      expect(destinoAoEsgotar(categoria)).toBeTruthy();
    }
  });
});

describe('deveTentarDeNovo', () => {
  it('para exatamente no limite da categoria', () => {
    expect(deveTentarDeNovo('INDISPONIVEL', 1)).toBe(true);
    expect(deveTentarDeNovo('INDISPONIVEL', 2)).toBe(true);
    expect(deveTentarDeNovo('INDISPONIVEL', 3)).toBe(false);
  });

  it('nunca tenta de novo o que não é retentável, nem na primeira falha', () => {
    expect(deveTentarDeNovo('REQUISICAO_INVALIDA', 1)).toBe(false);
    expect(deveTentarDeNovo('RECUSA_DE_CONTEUDO', 1)).toBe(false);
  });
});

describe('atrasoDoBackoffMs', () => {
  it('cresce exponencialmente entre tentativas', () => {
    const semJitter = 0;
    expect(atrasoDoBackoffMs(1, semJitter)).toBe(2_000);
    expect(atrasoDoBackoffMs(2, semJitter)).toBe(8_000);
    expect(atrasoDoBackoffMs(3, semJitter)).toBe(32_000);
  });

  it('respeita o teto mesmo com jitter no máximo', () => {
    expect(atrasoDoBackoffMs(10, 1)).toBe(60_000);
  });

  it('aplica jitter de até 50% para cima', () => {
    // Sem jitter, N workers que falharam juntos voltam juntos e martelam o
    // fornecedor no momento em que ele tenta se recuperar.
    expect(atrasoDoBackoffMs(1, 1)).toBe(3_000);
    expect(atrasoDoBackoffMs(1, 0.5)).toBe(2_500);
  });

  it('é determinístico: o sorteio entra por parâmetro', () => {
    expect(atrasoDoBackoffMs(2, 0.37)).toBe(atrasoDoBackoffMs(2, 0.37));
  });

  it('ignora sorteio fora da faixa em vez de produzir atraso absurdo', () => {
    expect(atrasoDoBackoffMs(1, -5)).toBe(2_000);
    expect(atrasoDoBackoffMs(1, 99)).toBe(3_000);
  });
});

describe('ErroDoExtrator', () => {
  it('carrega a categoria para que quem chamou possa decidir', () => {
    const erro = new ErroDoExtrator('LIMITE_TAXA', 'excedeu a cota', 5_000);
    expect(erro.categoria).toBe('LIMITE_TAXA');
    expect(erro.esperarMs).toBe(5_000);
    expect(erro).toBeInstanceOf(Error);
  });

  it('aceita não saber quanto esperar', () => {
    expect(new ErroDoExtrator('INDISPONIVEL', 'sem resposta').esperarMs).toBeNull();
  });
});
