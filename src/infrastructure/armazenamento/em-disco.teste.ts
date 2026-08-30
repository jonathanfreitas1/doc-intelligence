/**
 * Testes do armazenamento em disco.
 *
 * Ficam na suíte unitária, e não na de integração, por um critério explícito:
 * o que separa as duas não é "usa I/O", é "precisa de infraestrutura externa".
 * Disco local sempre existe; PostgreSQL precisa de Docker (AGENTS.md §6).
 */

import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  executavelFicticio,
  jpegFicticio,
  lixoFicticio,
  pdfFicticio,
  pngFicticio,
  webpFicticio,
} from '../../../testes/fixtures/arquivos-ficticios.js';
import { ArmazenamentoEmDisco } from './em-disco.js';

const LIMITE = 1024 * 1024;

let base: string;
let armazenamento: ArmazenamentoEmDisco;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'docint-teste-'));
  armazenamento = new ArmazenamentoEmDisco(base);
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** Entrega o conteúdo em blocos pequenos, como um upload real chega. */
function fluxoDe(conteudo: Buffer, tamanhoDoBloco = 64): Readable {
  const blocos: Buffer[] = [];
  for (let i = 0; i < conteudo.length; i += tamanhoDoBloco) {
    blocos.push(conteudo.subarray(i, i + tamanhoDoBloco));
  }
  return Readable.from(blocos);
}

function sha256(conteudo: Buffer): string {
  return createHash('sha256').update(conteudo).digest('hex');
}

describe('hash em streaming', () => {
  it('calcula o SHA-256 real do conteúdo', async () => {
    const conteudo = jpegFicticio(5_000);
    const recebido = await armazenamento.receber(fluxoDe(conteudo), {
      tamanhoMaximoBytes: LIMITE,
    });

    expect(recebido.hashConteudo).toBe(sha256(conteudo));
    expect(recebido.tamanhoBytes).toBe(conteudo.length);
  });

  it('produz o mesmo hash para o mesmo conteúdo, em execuções distintas', async () => {
    // É a premissa da deduplicação: sem isto, ADR-007 não funciona.
    const conteudo = pdfFicticio(3_000);
    const a = await armazenamento.receber(fluxoDe(conteudo), { tamanhoMaximoBytes: LIMITE });
    const b = await armazenamento.receber(fluxoDe(conteudo, 7), { tamanhoMaximoBytes: LIMITE });

    expect(a.hashConteudo).toBe(b.hashConteudo);
    // Mesmo hash, temporários distintos: nada é sobrescrito por acidente.
    expect(a.referenciaTemporaria).not.toBe(b.referenciaTemporaria);
  });

  it('não depende do tamanho dos blocos em que o fluxo chega', async () => {
    const conteudo = pngFicticio(9_000);
    const miudo = await armazenamento.receber(fluxoDe(conteudo, 1), { tamanhoMaximoBytes: LIMITE });
    const graudo = await armazenamento.receber(fluxoDe(conteudo, 8_192), {
      tamanhoMaximoBytes: LIMITE,
    });

    expect(miudo.hashConteudo).toBe(graudo.hashConteudo);
  });
});

describe('detecção de tipo por magic bytes (RNF-15)', () => {
  it('reconhece os formatos que o escritório recebe', async () => {
    const casos: Array<[Buffer, string]> = [
      [jpegFicticio(), 'image/jpeg'],
      [pngFicticio(), 'image/png'],
      [webpFicticio(), 'image/webp'],
      [pdfFicticio(), 'application/pdf'],
    ];

    for (const [conteudo, esperado] of casos) {
      const recebido = await armazenamento.receber(fluxoDe(conteudo), {
        tamanhoMaximoBytes: LIMITE,
      });
      expect(recebido.mimeTypeDetectado).toBe(esperado);
    }
  });

  it('reconhece um executável pelo que ele é, não pelo que o nome diz', async () => {
    // O "boleto.pdf" que na verdade é um .exe. O adaptador nem recebe o nome:
    // não há como o nome influenciar a decisão.
    const recebido = await armazenamento.receber(fluxoDe(executavelFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    expect(recebido.mimeTypeDetectado).not.toBe('application/pdf');
  });

  it('devolve null para bytes sem assinatura reconhecível', async () => {
    const recebido = await armazenamento.receber(fluxoDe(lixoFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    expect(recebido.mimeTypeDetectado).toBeNull();
  });

  it('devolve null para arquivo vazio, sem quebrar', async () => {
    const recebido = await armazenamento.receber(Readable.from([]), {
      tamanhoMaximoBytes: LIMITE,
    });
    expect(recebido.mimeTypeDetectado).toBeNull();
    expect(recebido.tamanhoBytes).toBe(0);
  });
});

describe('limite de tamanho aplicado durante a leitura (RNF-19)', () => {
  it('sinaliza o excesso e para de ler antes de consumir o arquivo inteiro', async () => {
    const conteudo = jpegFicticio(50_000);
    const recebido = await armazenamento.receber(fluxoDe(conteudo, 512), {
      tamanhoMaximoBytes: 4_096,
    });

    expect(recebido.excedeuLimite).toBe(true);
    // O que importa: não consumimos os 50 kB para só então reclamar.
    expect(recebido.tamanhoBytes).toBeLessThanOrEqual(4_096);
  });

  it('aceita exatamente no limite', async () => {
    const conteudo = jpegFicticio(4_096);
    const recebido = await armazenamento.receber(fluxoDe(conteudo, 512), {
      tamanhoMaximoBytes: 4_096,
    });

    expect(recebido.excedeuLimite).toBe(false);
    expect(recebido.tamanhoBytes).toBe(4_096);
  });
});

describe('ciclo temporário → definitivo', () => {
  it('efetivar promove o arquivo e o torna legível pela chave', async () => {
    const conteudo = pdfFicticio(4_000);
    const recebido = await armazenamento.receber(fluxoDe(conteudo), {
      tamanhoMaximoBytes: LIMITE,
    });

    expect(await armazenamento.existe('doc-001.pdf')).toBe(false);
    await armazenamento.efetivar(recebido.referenciaTemporaria, 'doc-001.pdf');
    expect(await armazenamento.existe('doc-001.pdf')).toBe(true);

    const lido = await armazenamento.ler('doc-001.pdf');
    const pedacos: Buffer[] = [];
    for await (const p of lido) pedacos.push(Buffer.from(p as Buffer));
    expect(Buffer.concat(pedacos).equals(conteudo)).toBe(true);
  });

  it('efetivar não deixa o temporário para trás', async () => {
    const recebido = await armazenamento.receber(fluxoDe(jpegFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    await armazenamento.efetivar(recebido.referenciaTemporaria, 'doc-002.jpg');

    expect(await readdir(join(base, 'temporarios'))).toEqual([]);
  });

  it('descartar remove o temporário sem promover nada', async () => {
    const recebido = await armazenamento.receber(fluxoDe(jpegFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    await armazenamento.descartar(recebido.referenciaTemporaria);

    expect(await readdir(join(base, 'temporarios'))).toEqual([]);
    expect(await readdir(join(base, 'documentos'))).toEqual([]);
  });

  it('descartar duas vezes não lança — é chamado em caminho de erro', async () => {
    const recebido = await armazenamento.receber(fluxoDe(jpegFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    await armazenamento.descartar(recebido.referenciaTemporaria);
    await expect(armazenamento.descartar(recebido.referenciaTemporaria)).resolves.toBeUndefined();
  });

  it('ler uma chave inexistente lança em vez de devolver fluxo vazio', async () => {
    await expect(armazenamento.ler('nunca-existiu.jpg')).rejects.toThrow();
  });

  it('se recupera se o diretório sumir em tempo de execução', async () => {
    // Volume desmontado, tmpfs limpo, alguém apagando a pasta. Com o `mkdir`
    // cacheado, toda operação seguinte falhava até reiniciar o processo.
    const primeiro = await armazenamento.receber(fluxoDe(jpegFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    await armazenamento.efetivar(primeiro.referenciaTemporaria, 'antes.jpg');

    await rm(base, { recursive: true, force: true });

    const depois = await armazenamento.receber(fluxoDe(pngFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    await armazenamento.efetivar(depois.referenciaTemporaria, 'depois.png');

    expect(await armazenamento.existe('depois.png')).toBe(true);
  });
});

describe('travessia de diretório (RNF-16)', () => {
  it('recusa chave que tenta escapar do diretório de documentos', async () => {
    const recebido = await armazenamento.receber(fluxoDe(jpegFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });

    for (const maliciosa of ['../fora.jpg', '../../etc/passwd', 'sub/../../fora.jpg']) {
      await expect(
        armazenamento.efetivar(recebido.referenciaTemporaria, maliciosa),
      ).rejects.toThrow(/inválida/i);
    }
  });

  it('recusa leitura por caminho absoluto', async () => {
    await expect(armazenamento.ler('/etc/passwd')).rejects.toThrow(/inválida/i);
  });

  it('mantém os blobs fora de qualquer diretório servido — dois níveis abaixo da base', async () => {
    const recebido = await armazenamento.receber(fluxoDe(jpegFicticio()), {
      tamanhoMaximoBytes: LIMITE,
    });
    await armazenamento.efetivar(recebido.referenciaTemporaria, 'doc-003.jpg');

    expect(await readdir(base)).toEqual(expect.arrayContaining(['documentos', 'temporarios']));
    expect(await readdir(join(base, 'documentos'))).toEqual(['doc-003.jpg']);
  });
});
