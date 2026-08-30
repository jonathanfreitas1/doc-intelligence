import { describe, expect, it } from 'vitest';

import {
  CursorInvalido,
  LIMITE_MAXIMO,
  LIMITE_PADRAO,
  ListarDocumentos,
  codificarCursor,
  decodificarCursor,
} from './listar-documentos.js';
import { novoDocumento } from '../domain/documento.js';
import { RepositorioEmMemoria } from '../../testes/dubles/dubles.js';

describe('cursor', () => {
  it('ida e volta preserva instante e id', () => {
    const criadoEm = new Date('2026-08-30T12:34:56.789Z');
    const decodificado = decodificarCursor(codificarCursor(criadoEm, '01ABC'));

    expect(decodificado.criadoEm.toISOString()).toBe(criadoEm.toISOString());
    expect(decodificado.id).toBe('01ABC');
  });

  it('é opaco: não expõe página nem offset', () => {
    // Se o cliente conseguisse construir o cursor, a paginação por keyset
    // viraria contrato público e não poderia mais ser trocada.
    const cursor = codificarCursor(new Date('2026-08-30T12:00:00Z'), '01ABC');
    expect(cursor).not.toContain('2026');
    expect(cursor).not.toContain('01ABC');
  });

  it('recusa cursor corrompido em vez de devolver página errada', () => {
    for (const lixo of ['', 'nao-e-base64!!', Buffer.from('sem-separador').toString('base64url')]) {
      expect(() => decodificarCursor(lixo)).toThrow(CursorInvalido);
    }
  });

  it('recusa cursor com data inválida', () => {
    const ruim = Buffer.from('data-que-nao-existe|01ABC', 'utf8').toString('base64url');
    expect(() => decodificarCursor(ruim)).toThrow(CursorInvalido);
  });

  it('aceita id que contém o separador', () => {
    // Tudo depois do primeiro "|" é o id. ULIDs não contêm o caractere, mas o
    // decodificador não deve depender disso — e a primeira versão dependia.
    const decodificado = decodificarCursor(
      codificarCursor(new Date('2026-08-30T12:00:00Z'), 'id|estranho'),
    );
    expect(decodificado.id).toBe('id|estranho');
  });
});

describe('ListarDocumentos', () => {
  function repositorioCom(quantidade: number): RepositorioEmMemoria {
    const repositorio = new RepositorioEmMemoria();
    for (let i = 0; i < quantidade; i += 1) {
      const id = `doc-${String(i).padStart(3, '0')}`;
      repositorio.documentos.set(
        id,
        novoDocumento({
          id,
          hashConteudo: `${i}`.padEnd(64, '0'),
          nomeOriginal: 'f.jpg',
          mimeType: 'image/jpeg',
          tamanhoBytes: 10,
          chaveArmazenamento: `${id}.jpg`,
          // Instantes distintos, do mais antigo para o mais novo.
          agora: new Date(Date.UTC(2026, 7, 30, 12, 0, i)),
        }),
      );
    }
    return repositorio;
  }

  it('devolve a página mais recente primeiro', async () => {
    const caso = new ListarDocumentos({ repositorio: repositorioCom(5) });
    const pagina = await caso.executar({ limite: 2 });

    expect(pagina.itens.map((d) => d.id)).toEqual(['doc-004', 'doc-003']);
    expect(pagina.temMais).toBe(true);
    expect(pagina.proximoCursor).toBeTruthy();
  });

  it('percorre todas as páginas sem repetir nem pular', async () => {
    const caso = new ListarDocumentos({ repositorio: repositorioCom(7) });
    const vistos: string[] = [];
    let cursor: string | null = null;

    do {
      const pagina: Awaited<ReturnType<typeof caso.executar>> = await caso.executar({
        limite: 3,
        cursor,
      });
      vistos.push(...pagina.itens.map((d) => d.id));
      cursor = pagina.proximoCursor;
    } while (cursor !== null);

    expect(vistos).toHaveLength(7);
    expect(new Set(vistos).size).toBe(7);
  });

  it('não devolve cursor na última página', async () => {
    // Um cursor que leva a nada faria o cliente fazer uma requisição a mais em
    // toda listagem.
    const caso = new ListarDocumentos({ repositorio: repositorioCom(2) });
    const pagina = await caso.executar({ limite: 5 });

    expect(pagina.temMais).toBe(false);
    expect(pagina.proximoCursor).toBeNull();
  });

  it('limita o tamanho da página pedida', async () => {
    const repositorio = repositorioCom(1);
    const caso = new ListarDocumentos({ repositorio });

    await caso.executar({ limite: 9_999 });
    // Sem teto, um cliente distraído pediria a base inteira numa requisição.
    expect(repositorio.ultimoFiltro?.limite).toBe(LIMITE_MAXIMO);

    await caso.executar({ limite: 0 });
    expect(repositorio.ultimoFiltro?.limite).toBe(1);

    await caso.executar({});
    expect(repositorio.ultimoFiltro?.limite).toBe(LIMITE_PADRAO);
  });

  it('repassa os filtros ao repositório', async () => {
    const repositorio = repositorioCom(1);
    const caso = new ListarDocumentos({ repositorio });

    await caso.executar({ estados: ['PROCESSADO'], tipos: ['LAUDO'], destino: 'CONFERENCIA' });

    expect(repositorio.ultimoFiltro?.estados).toEqual(['PROCESSADO']);
    expect(repositorio.ultimoFiltro?.tipos).toEqual(['LAUDO']);
    expect(repositorio.ultimoFiltro?.destino).toBe('CONFERENCIA');
  });

  it('propaga cursor inválido em vez de listar do começo', async () => {
    // Listar do começo em silêncio faria o cliente reprocessar tudo achando
    // que continuou de onde parou.
    const caso = new ListarDocumentos({ repositorio: repositorioCom(3) });
    await expect(caso.executar({ cursor: 'invalido!!' })).rejects.toThrow(CursorInvalido);
  });
});
