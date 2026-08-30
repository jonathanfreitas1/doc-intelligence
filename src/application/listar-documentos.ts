/**
 * Caso de uso: listar documentos processados (RF-M15).
 *
 * O cursor é opaco de propósito. Se ele fosse um número de página, o cliente
 * poderia construí-lo, e aí a paginação por keyset viraria contrato público —
 * impossível de trocar depois. Opaco, ele é só "continue de onde parou".
 */

import type { DestinoDeRoteamento } from '../domain/confianca.js';
import type { Documento } from '../domain/documento.js';
import type { EstadoDocumento } from '../domain/estado.js';
import type { TipoDocumento } from '../domain/tipo-documento.js';
import type { DocumentoRepositorio } from '../ports/documento-repositorio.js';

export const LIMITE_PADRAO = 50;
export const LIMITE_MAXIMO = 100;

export class CursorInvalido extends Error {
  constructor() {
    super('Cursor de paginação inválido.');
    this.name = 'CursorInvalido';
  }
}

export interface ConsultaDeListagem {
  readonly estados?: readonly EstadoDocumento[];
  readonly tipos?: readonly TipoDocumento[];
  readonly destino?: DestinoDeRoteamento | null;
  readonly de?: Date | null;
  readonly ate?: Date | null;
  readonly limite?: number;
  readonly cursor?: string | null;
}

export interface ResultadoDaListagem {
  readonly itens: readonly Documento[];
  readonly proximoCursor: string | null;
  readonly temMais: boolean;
}

/** `criadoEm|id` em base64url. Opaco para quem consome, trivial de depurar. */
export function codificarCursor(criadoEm: Date, id: string): string {
  return Buffer.from(`${criadoEm.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodificarCursor(cursor: string): { criadoEm: Date; id: string } {
  let texto: string;
  try {
    texto = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    throw new CursorInvalido();
  }

  // PRIMEIRO separador, não o último: a data vem antes, e uma data ISO nunca
  // contém `|` — então tudo depois do primeiro pertence ao id, mesmo que o id
  // contenha o caractere. Com `lastIndexOf`, um id com `|` corrompia a data.
  const separador = texto.indexOf('|');
  if (separador <= 0) throw new CursorInvalido();

  const criadoEm = new Date(texto.slice(0, separador));
  const id = texto.slice(separador + 1);

  if (Number.isNaN(criadoEm.getTime()) || id === '') throw new CursorInvalido();
  return { criadoEm, id };
}

export class ListarDocumentos {
  readonly #repositorio: DocumentoRepositorio;

  constructor(deps: { repositorio: DocumentoRepositorio }) {
    this.#repositorio = deps.repositorio;
  }

  async executar(consulta: ConsultaDeListagem = {}): Promise<ResultadoDaListagem> {
    const limite = Math.min(Math.max(consulta.limite ?? LIMITE_PADRAO, 1), LIMITE_MAXIMO);

    const pagina = await this.#repositorio.listar({
      estados: consulta.estados ?? [],
      tipos: consulta.tipos ?? [],
      destino: consulta.destino ?? null,
      de: consulta.de ?? null,
      ate: consulta.ate ?? null,
      limite,
      apos: consulta.cursor ? decodificarCursor(consulta.cursor) : null,
    });

    const ultimo = pagina.itens.at(-1);

    return {
      itens: pagina.itens,
      // Só há cursor se houver próxima página: devolver um cursor que leva a
      // nada faria o cliente fazer uma requisição a mais em toda listagem.
      proximoCursor:
        pagina.temMais && ultimo ? codificarCursor(ultimo.criadoEm, ultimo.id) : null,
      temMais: pagina.temMais,
    };
  }
}
