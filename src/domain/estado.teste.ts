import { describe, expect, it } from 'vitest';

import {
  ESTADOS,
  TransicaoInvalida,
  destinosPossiveis,
  podeReprocessar,
  podeTransitar,
  temResultado,
  transitar,
} from './estado.js';
import type { EstadoDocumento } from './estado.js';

describe('máquina de estados do documento', () => {
  it('percorre o caminho feliz completo', () => {
    expect(podeTransitar('RECEBIDO', 'EM_PROCESSAMENTO')).toBe(true);
    expect(podeTransitar('EM_PROCESSAMENTO', 'PROCESSADO')).toBe(true);
  });

  it('permite que o processamento termine em conferência ou em falha', () => {
    expect(podeTransitar('EM_PROCESSAMENTO', 'AGUARDANDO_CONFERENCIA')).toBe(true);
    expect(podeTransitar('EM_PROCESSAMENTO', 'FALHA_PERMANENTE')).toBe(true);
  });

  it('não deixa pular o processamento: RECEBIDO nunca vai direto a PROCESSADO', () => {
    expect(podeTransitar('RECEBIDO', 'PROCESSADO')).toBe(false);
    expect(podeTransitar('RECEBIDO', 'AGUARDANDO_CONFERENCIA')).toBe(false);
  });

  it('trata FALHA_PERMANENTE como recuperável, não como fim de linha (RF-M13)', () => {
    // O documento nunca é perdido: fica visível e reprocessável.
    expect(podeTransitar('FALHA_PERMANENTE', 'EM_PROCESSAMENTO')).toBe(true);
    expect(podeReprocessar('FALHA_PERMANENTE')).toBe(true);
  });

  it('permite reprocessar o que já foi processado ou está na fila de conferência', () => {
    expect(podeReprocessar('PROCESSADO')).toBe(true);
    expect(podeReprocessar('AGUARDANDO_CONFERENCIA')).toBe(true);
  });

  it('trata CONFERIDO como terminal: automação não desfaz trabalho humano', () => {
    expect(destinosPossiveis('CONFERIDO')).toEqual([]);
    expect(podeReprocessar('CONFERIDO')).toBe(false);
    for (const destino of ESTADOS) {
      expect(podeTransitar('CONFERIDO', destino)).toBe(false);
    }
  });

  it('nenhum estado transita para si mesmo', () => {
    for (const estado of ESTADOS) {
      expect(podeTransitar(estado, estado)).toBe(false);
    }
  });

  it('só EM_PROCESSAMENTO produz resultado, e conferência preserva o resultado', () => {
    const comResultado = ESTADOS.filter(temResultado);
    expect(comResultado).toEqual(['PROCESSADO', 'AGUARDANDO_CONFERENCIA', 'CONFERIDO']);
  });

  describe('transitar()', () => {
    it('devolve o estado novo quando a transição é válida', () => {
      expect(transitar('RECEBIDO', 'EM_PROCESSAMENTO')).toBe('EM_PROCESSAMENTO');
    });

    it('lança TransicaoInvalida dizendo quais eram os destinos possíveis', () => {
      expect(() => transitar('RECEBIDO', 'CONFERIDO')).toThrow(TransicaoInvalida);
      expect(() => transitar('RECEBIDO', 'CONFERIDO')).toThrow(/EM_PROCESSAMENTO/);
    });

    it('informa a origem e o destino recusados no erro', () => {
      try {
        transitar('CONFERIDO', 'EM_PROCESSAMENTO');
        expect.unreachable('deveria ter lançado');
      } catch (erro) {
        expect(erro).toBeInstanceOf(TransicaoInvalida);
        const invalida = erro as TransicaoInvalida;
        expect(invalida.de).toBe<EstadoDocumento>('CONFERIDO');
        expect(invalida.para).toBe<EstadoDocumento>('EM_PROCESSAMENTO');
      }
    });
  });
});
