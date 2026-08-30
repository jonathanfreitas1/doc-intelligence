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

import type { Canal, Documento, Recebimento } from '../domain/documento.js';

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

export interface DocumentoRepositorio {
  registrarRecebimento(entrada: EntradaDoRegistro): Promise<ResultadoDoRegistro>;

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
