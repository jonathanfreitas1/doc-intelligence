import { ulid } from 'ulid';

import type { GeradorDeId } from '../ports/gerador-de-id.js';

/**
 * ULID e não UUIDv4: é ordenável no tempo, o que dá localidade de índice (as
 * inserções ficam no fim do B-tree em vez de espalhadas) e permite paginação
 * por keyset usando o próprio id como desempate. E, ao contrário de um serial,
 * não expõe quantos documentos o escritório recebeu.
 */
export class GeradorUlid implements GeradorDeId {
  gerar(): string {
    return ulid();
  }
}
