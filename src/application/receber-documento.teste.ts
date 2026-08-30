import { Readable } from 'node:stream';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  ArmazenamentoEmMemoria,
  AuditoriaEmMemoria,
  GeradorSequencial,
  RegistradorEmMemoria,
  RelogioFixo,
  RepositorioEmMemoria,
} from '../../testes/dubles/dubles.js';
import { ArquivoRecusado, ReceberDocumento } from './receber-documento.js';
import type { ComandoReceberDocumento } from './receber-documento.js';

const CONTEUDO = Buffer.from('conteúdo fictício de um comprovante');
const OUTRO_CONTEUDO = Buffer.from('outro documento, outros bytes');

let repositorio: RepositorioEmMemoria;
let armazenamento: ArmazenamentoEmMemoria;
let registrador: RegistradorEmMemoria;
let auditoria: AuditoriaEmMemoria;
let caso: ReceberDocumento;

beforeEach(() => {
  repositorio = new RepositorioEmMemoria();
  armazenamento = new ArmazenamentoEmMemoria();
  registrador = new RegistradorEmMemoria();
  auditoria = new AuditoriaEmMemoria();
  caso = new ReceberDocumento({
    repositorio,
    armazenamento,
    relogio: new RelogioFixo(),
    ids: new GeradorSequencial(),
    registrador,
    auditoria,
    tamanhoMaximoBytes: 1_000,
  });
});

function comando(ajustes: Partial<ComandoReceberDocumento> = {}): ComandoReceberDocumento {
  return {
    fluxo: Readable.from([CONTEUDO]),
    nomeOriginal: 'WhatsApp Image 2026-08-11 at 09.12.33.jpeg',
    canal: 'whatsapp',
    referenciaExterna: null,
    chaveIdempotencia: null,
    recebidoPor: 'atendimento',
    correlationId: 'corr-1',
    ...ajustes,
  };
}

describe('ReceberDocumento — caminho feliz (RF-M1, RF-M4)', () => {
  it('cria o documento em RECEBIDO e enfileira uma tarefa', async () => {
    const resultado = await caso.executar(comando());

    expect(resultado.duplicado).toBe(false);
    expect(resultado.documento.estado).toBe('RECEBIDO');
    expect(resultado.totalDeRecebimentos).toBe(1);
    expect(repositorio.tarefasEnfileiradas).toHaveLength(1);
  });

  it('nasce sem tipo, sem confiança e sem nome proposto', async () => {
    // Um documento que nascesse "pronto" mentiria sobre o próprio conteúdo.
    const { documento } = await caso.executar(comando());
    expect(documento.tipoDetectado).toBeNull();
    expect(documento.confiancaClassificacao).toBeNull();
    expect(documento.nomeProposto).toBeNull();
    expect(documento.destinoRoteamento).toBeNull();
  });

  it('grava o blob com chave derivada do id e do tipo detectado, não do nome enviado', async () => {
    const { documento } = await caso.executar(comando());

    expect(documento.chaveArmazenamento).toBe(`${documento.id}.jpg`);
    expect(await armazenamento.existe(documento.chaveArmazenamento)).toBe(true);
    // O nome que a pessoa deu ao arquivo nunca vira caminho (RNF-16).
    expect(documento.chaveArmazenamento).not.toContain('WhatsApp');
  });

  it('preserva o nome original apenas como proveniência', async () => {
    const { documento } = await caso.executar(comando());
    expect(documento.nomeOriginal).toBe('WhatsApp Image 2026-08-11 at 09.12.33.jpeg');
  });

  it('não deixa temporário para trás', async () => {
    await caso.executar(comando());
    expect(armazenamento.temporarios.size).toBe(0);
  });
});

describe('ReceberDocumento — deduplicação (RF-M3, ADR-007)', () => {
  it('o mesmo arquivo enviado três vezes gera 1 documento, 3 recebimentos e 1 tarefa', async () => {
    // Este é o critério CA2 no nível da aplicação: a duplicata não pode gerar
    // trabalho, porque trabalho é dinheiro pago ao fornecedor.
    const primeiro = await caso.executar(comando());
    const segundo = await caso.executar(comando({ fluxo: Readable.from([CONTEUDO]) }));
    const terceiro = await caso.executar(
      comando({ fluxo: Readable.from([CONTEUDO]), canal: 'email' }),
    );

    expect(repositorio.documentos.size).toBe(1);
    expect(repositorio.recebimentos).toHaveLength(3);
    expect(repositorio.tarefasEnfileiradas).toHaveLength(1);

    expect(primeiro.duplicado).toBe(false);
    expect(segundo.duplicado).toBe(true);
    expect(terceiro.duplicado).toBe(true);
    expect(terceiro.totalDeRecebimentos).toBe(3);
  });

  it('devolve sempre o mesmo documento nos reenvios', async () => {
    const primeiro = await caso.executar(comando());
    const segundo = await caso.executar(comando({ fluxo: Readable.from([CONTEUDO]) }));
    expect(segundo.documento.id).toBe(primeiro.documento.id);
  });

  it('não grava um segundo blob para o mesmo conteúdo', async () => {
    await caso.executar(comando());
    await caso.executar(comando({ fluxo: Readable.from([CONTEUDO]) }));
    expect(armazenamento.definitivos.size).toBe(1);
    expect(armazenamento.descartados).toHaveLength(1);
  });

  it('registra o canal de cada reenvio, em vez de descartar o sinal', async () => {
    // "Veio pelo WhatsApp às 9h02 e o atendimento mandou por e-mail às 11h" é
    // informação de negócio: pode indicar que o cliente não recebeu retorno.
    await caso.executar(comando());
    await caso.executar(comando({ fluxo: Readable.from([CONTEUDO]), canal: 'presencial' }));

    const canais = repositorio.recebimentos.map((r) => r.canal);
    expect(canais).toEqual(['whatsapp', 'presencial']);
    expect(repositorio.recebimentos.map((r) => r.foiDuplicata)).toEqual([false, true]);
  });

  it('conteúdos diferentes continuam sendo documentos diferentes', async () => {
    await caso.executar(comando());
    await caso.executar(comando({ fluxo: Readable.from([OUTRO_CONTEUDO]) }));

    expect(repositorio.documentos.size).toBe(2);
    expect(repositorio.tarefasEnfileiradas).toHaveLength(2);
  });
});

describe('ReceberDocumento — idempotência de requisição (docs/09 §9.2)', () => {
  it('a mesma chave devolve o resultado anterior sem tocar no armazenamento', async () => {
    const primeiro = await caso.executar(comando({ chaveIdempotencia: 'req-1' }));
    const gravacoesAntes = armazenamento.definitivos.size;

    const repetido = await caso.executar(
      comando({ fluxo: Readable.from([CONTEUDO]), chaveIdempotencia: 'req-1' }),
    );

    expect(repetido.documento.id).toBe(primeiro.documento.id);
    expect(repetido.duplicado).toBe(true);
    expect(armazenamento.definitivos.size).toBe(gravacoesAntes);
    expect(repositorio.recebimentos).toHaveLength(1);
  });

  it('chaves diferentes para o mesmo conteúdo ainda caem na deduplicação por hash', async () => {
    await caso.executar(comando({ chaveIdempotencia: 'req-1' }));
    const outro = await caso.executar(
      comando({ fluxo: Readable.from([CONTEUDO]), chaveIdempotencia: 'req-2' }),
    );

    expect(outro.duplicado).toBe(true);
    expect(repositorio.documentos.size).toBe(1);
  });
});

describe('ReceberDocumento — recusa (RF-M2, RNF-19)', () => {
  it('recusa arquivo acima do limite sem persistir nada', async () => {
    const grande = Buffer.alloc(2_000, 7);

    await expect(caso.executar(comando({ fluxo: Readable.from([grande]) }))).rejects.toThrow(
      ArquivoRecusado,
    );

    expect(repositorio.documentos.size).toBe(0);
    expect(repositorio.tarefasEnfileiradas).toHaveLength(0);
    expect(armazenamento.definitivos.size).toBe(0);
    expect(armazenamento.temporarios.size).toBe(0);
  });

  it('recusa tipo não suportado — um .exe renomeado para .pdf não passa', async () => {
    armazenamento.mimeTypeDetectado = 'application/x-msdownload';

    await expect(
      caso.executar(comando({ nomeOriginal: 'boleto.pdf' })),
    ).rejects.toMatchObject({ motivo: 'TIPO_ARQUIVO_NAO_SUPORTADO' });

    expect(repositorio.documentos.size).toBe(0);
  });

  it('recusa arquivo vazio', async () => {
    await expect(
      caso.executar(comando({ fluxo: Readable.from([Buffer.alloc(0)]) })),
    ).rejects.toMatchObject({ motivo: 'ARQUIVO_VAZIO' });
  });

  it('descarta o temporário em toda recusa', async () => {
    armazenamento.mimeTypeDetectado = 'application/zip';
    await expect(caso.executar(comando())).rejects.toThrow(ArquivoRecusado);

    expect(armazenamento.temporarios.size).toBe(0);
    expect(armazenamento.descartados).toHaveLength(1);
  });
});

describe('ReceberDocumento — privacidade no log (RF-M21, RNF-24)', () => {
  it('não registra o nome do arquivo enviado, que costuma conter o nome da pessoa', async () => {
    await caso.executar(
      comando({ nomeOriginal: 'rg-de-maria-da-silva-frente-e-verso.jpeg' }),
    );

    expect(registrador.tudoComoTexto()).not.toContain('maria-da-silva');
    expect(registrador.tudoComoTexto()).not.toContain('rg-de-maria');
  });

  it('registra apenas um prefixo do hash, nunca o hash inteiro', async () => {
    const { documento } = await caso.executar(comando());
    const evento = registrador.eventos.find((e) => e.evento === 'documento.recebido');

    expect(evento?.dados.hashPrefixo).toBe(documento.hashConteudo.slice(0, 12));
    expect(registrador.tudoComoTexto()).not.toContain(documento.hashConteudo);
  });

  it('propaga o correlationId para todos os eventos', async () => {
    await caso.executar(comando({ correlationId: 'corr-abc' }));
    expect(registrador.eventos.length).toBeGreaterThan(0);
    for (const evento of registrador.eventos) {
      expect(evento.dados.correlationId).toBe('corr-abc');
    }
  });

  it('emite eventos distintos para recebimento e para duplicata', async () => {
    await caso.executar(comando());
    await caso.executar(comando({ fluxo: Readable.from([CONTEUDO]) }));

    expect(registrador.nomes()).toEqual([
      'documento.recebido',
      'documento.duplicata_detectada',
    ]);
  });
});
