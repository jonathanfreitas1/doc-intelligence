/**
 * O documento e o recebimento.
 *
 * A distinção entre os dois é a base de toda a estratégia de duplicidade
 * (ADR-007): existe UM documento por conteúdo único — identificado pelo hash —
 * e N recebimentos, um por vez que alguém enviou aquele arquivo.
 *
 * Descartar o reenvio em silêncio apagaria informação de negócio: "este
 * comprovante foi mandado três vezes em dez minutos" pode significar que o
 * cliente não recebeu confirmação, que o atendimento não confia no sistema, ou
 * que há um laço em alguma automação (docs/09 §9.1).
 */

import type { DestinoDeRoteamento, MotivoDeRoteamento } from './confianca.js';
import type { EstadoDocumento } from './estado.js';
import type { TipoDocumento } from './tipo-documento.js';

/** De onde o arquivo veio. Proveniência, não regra: nenhuma decisão depende disto hoje. */
export const CANAIS = ['whatsapp', 'email', 'presencial', 'api'] as const;
export type Canal = (typeof CANAIS)[number];

export interface Documento {
  readonly id: string;
  /** SHA-256 do conteúdo. É o eixo da deduplicação e tem índice único. */
  readonly hashConteudo: string;
  /**
   * Apenas proveniência. Nunca influencia decisão e NUNCA vai para log:
   * nomes de arquivo costumam conter o nome da pessoa (F-10, RNF-24).
   */
  readonly nomeOriginal: string;
  readonly mimeType: string;
  readonly tamanhoBytes: number;
  /** Gerada (UUID/ULID + extensão). Nunca deriva do nome enviado (RNF-16). */
  readonly chaveArmazenamento: string;
  readonly estado: EstadoDocumento;
  readonly tipoDetectado: TipoDocumento | null;
  readonly confiancaClassificacao: number | null;
  readonly confiancaMinimaCampos: number | null;
  readonly nomeProposto: string | null;
  readonly destinoRoteamento: DestinoDeRoteamento | null;
  readonly motivoRoteamento: MotivoDeRoteamento | null;
  readonly prioridade: number;
  /** Lock otimista (RNF-47). */
  readonly versao: number;
  readonly criadoEm: Date;
  readonly atualizadoEm: Date;
}

export interface Recebimento {
  readonly id: string;
  readonly documentoId: string;
  readonly canal: Canal;
  readonly referenciaExterna: string | null;
  readonly chaveIdempotencia: string | null;
  readonly nomeArquivoEnviado: string;
  /** Se ESTE envio caiu na deduplicação. O primeiro recebimento é sempre false. */
  readonly foiDuplicata: boolean;
  readonly recebidoPor: string;
  readonly recebidoEm: Date;
}

export interface DadosDoNovoDocumento {
  readonly id: string;
  readonly hashConteudo: string;
  readonly nomeOriginal: string;
  readonly mimeType: string;
  readonly tamanhoBytes: number;
  readonly chaveArmazenamento: string;
  readonly agora: Date;
}

/**
 * Constrói o estado inicial de um documento recém-recebido.
 *
 * Nasce em RECEBIDO, sem tipo, sem confiança e sem nome proposto — porque
 * ainda não passou pelo processamento. Um documento que nascesse "pronto"
 * mentiria sobre o próprio conteúdo, e é justamente o que a restrição CHECK em
 * docs/07 §7.1 impede no banco.
 */
export function novoDocumento(dados: DadosDoNovoDocumento): Documento {
  return {
    id: dados.id,
    hashConteudo: dados.hashConteudo,
    nomeOriginal: dados.nomeOriginal,
    mimeType: dados.mimeType,
    tamanhoBytes: dados.tamanhoBytes,
    chaveArmazenamento: dados.chaveArmazenamento,
    estado: 'RECEBIDO',
    tipoDetectado: null,
    confiancaClassificacao: null,
    confiancaMinimaCampos: null,
    nomeProposto: null,
    destinoRoteamento: null,
    motivoRoteamento: null,
    prioridade: 0,
    versao: 1,
    criadoEm: dados.agora,
    atualizadoEm: dados.agora,
  };
}

/**
 * A chave de armazenamento. Gerada a partir do id do documento e da extensão
 * do tipo DETECTADO — nunca do nome enviado, que é entrada não confiável e a
 * porta de entrada clássica para travessia de diretório (RNF-16).
 */
export function chaveDeArmazenamento(id: string, extensao: string): string {
  return `${id}.${extensao}`;
}
