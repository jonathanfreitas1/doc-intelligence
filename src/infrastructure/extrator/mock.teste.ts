import { Readable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { verificarContratoDoExtrator } from '../../ports/extrator-de-documento.contrato.js';
import { CatalogoDePrompts } from './catalogo-de-prompts.js';
import { ExtratorMock } from './mock.js';

const catalogo = CatalogoDePrompts.carregar();

// O mock passa pela mesma suíte que o adaptador real terá de passar.
verificarContratoDoExtrator('ExtratorMock', (cenario) => {
  const porCenario = {
    sucesso: 'sucesso-rapido',
    erro: 'falha-permanente',
    demora: 'timeout',
  } as const;
  return new ExtratorMock({ cenario: porCenario[cenario], catalogo });
});

function arquivo(hash = 'c'.repeat(64)) {
  return {
    abrirConteudo: async () => Readable.from([Buffer.from('x')]),
    mimeType: 'image/jpeg',
    tamanhoBytes: 1,
    hashConteudo: hash,
  };
}

const contexto = () => ({
  correlationId: 'corr',
  sinalDeAborto: new AbortController().signal,
  prazoMs: 5_000,
});

describe('ExtratorMock — o que só o dublê precisa garantir', () => {
  it('conta as chamadas, para que os testes possam provar que não gastamos', async () => {
    // É o contador que sustenta CA2 e CA16: sem ele, "a deduplicação evitou a
    // chamada" seria afirmação, não evidência.
    const extrator = new ExtratorMock({ cenario: 'sucesso-rapido', catalogo });
    expect(extrator.chamadas).toBe(0);

    await extrator.classificar(arquivo(), contexto());
    await extrator.extrair(arquivo(), 'CONTRATO', contexto());

    expect(extrator.chamadas).toBe(2);
  });

  it('deriva o tipo do hash, então o mesmo arquivo cai sempre no mesmo tipo', async () => {
    const extrator = new ExtratorMock({ cenario: 'sucesso-rapido', catalogo });
    const a = await extrator.classificar(arquivo('d'.repeat(64)), contexto());
    const b = await extrator.classificar(arquivo('d'.repeat(64)), contexto());
    const outro = await extrator.classificar(arquivo('1234abcd'.padEnd(64, '0')), contexto());

    expect(a.tipo).toBe(b.tipo);
    expect(typeof outro.tipo).toBe('string');
  });

  it('permite forçar o tipo, para exercitar caminhos específicos', async () => {
    const extrator = new ExtratorMock({
      cenario: 'sucesso-rapido',
      catalogo,
      tipoForcado: 'DESCONHECIDO',
    });
    expect((await extrator.classificar(arquivo(), contexto())).tipo).toBe('DESCONHECIDO');
  });

  it('cenário de baixa confiança devolve valores abaixo de todos os limiares', async () => {
    const extrator = new ExtratorMock({ cenario: 'baixa-confianca', catalogo });
    const r = await extrator.classificar(arquivo(), contexto());
    expect(r.confianca).toBeLessThan(0.85);
  });

  it('cenário de falha transitória falha duas vezes e sucede na terceira', async () => {
    // É o caminho que o retry existe para resolver (CA4), e ele precisa ser
    // determinístico — não sorteado.
    const extrator = new ExtratorMock({ cenario: 'falha-transitoria', catalogo });
    const mesmo = arquivo('e'.repeat(64));

    await expect(extrator.classificar(mesmo, contexto())).rejects.toMatchObject({
      categoria: 'INDISPONIVEL',
    });
    await expect(extrator.classificar(mesmo, contexto())).rejects.toMatchObject({
      categoria: 'INDISPONIVEL',
    });
    await expect(extrator.classificar(mesmo, contexto())).resolves.toBeDefined();
  });

  it('cenário de recusa lança RECUSA_DE_CONTEUDO, que não é retentável', async () => {
    const extrator = new ExtratorMock({ cenario: 'recusa', catalogo });
    await expect(extrator.classificar(arquivo(), contexto())).rejects.toMatchObject({
      categoria: 'RECUSA_DE_CONTEUDO',
    });
  });

  it('cenário de schema inválido lança SCHEMA_INVALIDO', async () => {
    const extrator = new ExtratorMock({ cenario: 'schema-invalido', catalogo });
    await expect(extrator.classificar(arquivo(), contexto())).rejects.toMatchObject({
      categoria: 'SCHEMA_INVALIDO',
    });
  });

  it('devolve custo em toda chamada, para a contabilidade existir antes do fornecedor real', async () => {
    const extrator = new ExtratorMock({ cenario: 'sucesso-rapido', catalogo });
    const r = await extrator.classificar(arquivo(), contexto());
    expect(r.metadados.custoEstimadoMicros).toBeGreaterThan(0);
  });

  it('só devolve valores obviamente fictícios', async () => {
    // O enunciado proíbe dado real de pessoa física, e um dublê com nomes
    // plausíveis acabaria copiado para uma fixture e daí para lugar indevido.
    const extrator = new ExtratorMock({ cenario: 'sucesso-rapido', catalogo });
    const r = await extrator.extrair(arquivo(), 'IDENTIDADE', contexto());

    for (const valor of Object.values(r.campos)) {
      expect(valor).toMatch(/FICTIC|^[0-9.\-/]+$|^SSP|^CRM|^RN$/i);
    }
  });
});

describe('CatalogoDePrompts', () => {
  it('carrega um prompt para classificação e um para cada tipo', () => {
    expect(catalogo.paraClassificacao().id).toBe('classificacao@v1');
    expect(catalogo.paraExtracao('CONTRACHEQUE').id).toBe('contracheque@v1');
    expect(catalogo.paraExtracao('COMPROVANTE_RESIDENCIA').id).toBe('comprovante-residencia@v1');
  });

  it('calcula hash real do conteúdo, e hashes distintos para prompts distintos', () => {
    const a = catalogo.paraExtracao('LAUDO');
    const b = catalogo.paraExtracao('CONTRATO');

    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toBe(b.hash);
  });

  it('falha na inicialização se um prompt não existir', () => {
    // O processo se recusa a subir sem os prompts que diz usar — em vez de
    // descobrir isso na primeira requisição do pico.
    expect(() => CatalogoDePrompts.carregar('/caminho/que/nao/existe')).toThrow(
      /Prompt não encontrado/,
    );
  });
});
