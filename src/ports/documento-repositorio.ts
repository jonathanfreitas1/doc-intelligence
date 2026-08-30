/**
 * A persistência do documento.
 *
 * A operação central é `registrarRecebimento`, e ela tem uma forma incomum de
 * propósito: recebe um documento CANDIDATO e devolve se ele foi criado ou se
 * caiu na deduplicação.
 *
 * A razão é que a unicidade é do banco, não da aplicação (RNF-42). Um `SELECT`
 * seguido de `INSERT` tem janela de corrida — e o cenário do enunciado é
 * exatamente esse: cliente e atendimento mandando o mesmo arquivo "por
 * precaução", possivelmente ao mesmo tempo. Deixar a decisão dentro do
 * adaptador permite que ele trate a violação de índice único como caminho
 * normal, que é onde essa lógica pertence.
 *
 * O documento, o recebimento e a tarefa nascem na mesma transação: não pode
 * existir documento sem tarefa (fica parado para sempre) nem tarefa sem
 * documento (estoura no worker) — RF-M4.
 */

import type { DestinoDeRoteamento } from '../domain/confianca.js';
import type { Canal, Documento, Recebimento } from '../domain/documento.js';
import type { EstadoDocumento } from '../domain/estado.js';
import type { TipoDocumento } from '../domain/tipo-documento.js';

export interface DadosDoRecebimento {
  readonly id: string;
  readonly canal: Canal;
  readonly referenciaExterna: string | null;
  readonly chaveIdempotencia: string | null;
  readonly nomeArquivoEnviado: string;
  readonly recebidoPor: string;
  readonly recebidoEm: Date;
}

export interface DadosDaTarefa {
  readonly id: string;
  readonly correlationId: string;
  readonly visivelEm: Date;
}

export interface EntradaDoRegistro {
  /** Só vira linha se o hash ainda não existir. */
  readonly candidato: Documento;
  readonly recebimento: DadosDoRecebimento;
  /** Não é enfileirada quando o documento é duplicata — é o que evita o custo. */
  readonly tarefa: DadosDaTarefa;
}

export type ResultadoDoRegistro =
  | {
      readonly situacao: 'CRIADO';
      readonly documento: Documento;
      readonly totalDeRecebimentos: 1;
    }
  | {
      readonly situacao: 'DUPLICATA';
      /** O documento que já existia, com o estado que ele tem agora. */
      readonly documento: Documento;
      readonly totalDeRecebimentos: number;
    };

export interface FiltroDeListagem {
  readonly estados: readonly EstadoDocumento[];
  readonly tipos: readonly TipoDocumento[];
  readonly destino: DestinoDeRoteamento | null;
  readonly de: Date | null;
  readonly ate: Date | null;
  readonly limite: number;
  /** Última chave lida, para a paginação por keyset. */
  readonly apos: { readonly criadoEm: Date; readonly id: string } | null;
}

export interface PaginaDeDocumentos {
  readonly itens: readonly Documento[];
  readonly temMais: boolean;
}

export interface DocumentoRepositorio {
  registrarRecebimento(entrada: EntradaDoRegistro): Promise<ResultadoDoRegistro>;

  /**
   * Paginação por keyset, não por `offset` (docs/06).
   *
   * Este sistema insere o tempo todo: com `offset`, um documento novo entrando
   * entre duas páginas empurra os demais e o cliente pula ou repete registros.
   * A chave é `(criadoEm DESC, id DESC)`, e o ULID desempata sem ambiguidade.
   */
  listar(filtro: FiltroDeListagem): Promise<PaginaDeDocumentos>;

  buscarPorId(id: string): Promise<Documento | null>;

  buscarPorHash(hashConteudo: string): Promise<Documento | null>;

  /**
   * Recebimentos de um documento, do mais antigo para o mais recente. É o que
   * responde "foi mandado três vezes, por dois canais diferentes".
   */
  listarRecebimentos(documentoId: string): Promise<readonly Recebimento[]>;

  /**
   * Recebimento já registrado com esta chave de idempotência, se houver.
   * Índice único parcial: a chave é opcional e vários nulos não podem colidir.
   */
  buscarPorChaveDeIdempotencia(chave: string): Promise<Recebimento | null>;
}
