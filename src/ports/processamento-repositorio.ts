/**
 * O que o processamento precisa persistir.
 *
 * Porta separada do `DocumentoRepositorio` porque são agregados diferentes:
 * um cuida da identidade do documento e dos seus recebimentos, este cuida do
 * histórico de execução — tentativas, extrações e o desfecho. Divergência
 * D-007: a especificação previa seis portas e não antecipou esta.
 *
 * `concluirComSucesso` faz tudo numa transação de propósito: extração gravada
 * sem o documento atualizado deixaria um documento que diz RECEBIDO com
 * resultado pronto, e o CHECK do banco existe justamente para impedir estados
 * que mentem sobre o próprio conteúdo.
 */

import type { DestinoDeRoteamento, MotivoDeRoteamento } from '../domain/confianca.js';
import type { EstadoDocumento } from '../domain/estado.js';
import type { Extracao } from '../domain/extracao.js';
import type { CategoriaDeErro } from '../domain/erros.js';
import type { TipoDocumento } from '../domain/tipo-documento.js';

export type EtapaDeProcessamento = 'CLASSIFICACAO' | 'EXTRACAO';

export interface AberturaDeTentativa {
  readonly id: string;
  readonly documentoId: string;
  readonly tarefaId: string;
  readonly numero: number;
  readonly etapa: EtapaDeProcessamento;
  readonly fornecedor: string;
  readonly modeloSolicitado: string;
  readonly promptId: string;
  readonly promptHash: string;
  readonly schemaVersao: number;
  readonly iniciadaEm: Date;
  readonly correlationId: string;
}

export interface FechamentoComSucesso {
  readonly modeloReportado: string | null;
  readonly duracaoMs: number;
  readonly tokensEntrada: number | null;
  readonly tokensSaida: number | null;
  readonly custoEstimadoMicros: number | null;
  readonly concluidaEm: Date;
}

export interface FechamentoComErro {
  readonly categoria: CategoriaDeErro;
  /** Mensagem do fornecedor, já truncada e sem conteúdo do documento. */
  readonly detalhe: string;
  readonly duracaoMs: number;
  readonly concluidaEm: Date;
}

export interface ChaveDeIdempotencia {
  readonly documentoId: string;
  readonly promptId: string;
  readonly promptHash: string;
  readonly modelo: string;
  readonly schemaVersao: number;
}

export interface ConclusaoComSucesso {
  readonly documentoId: string;
  readonly tentativaId: string;
  readonly extracaoId: string;
  readonly tipoDocumento: TipoDocumento;
  readonly campos: Readonly<Record<string, string | null>>;
  readonly confiancaPorCampo: Readonly<Record<string, number>>;
  readonly schemaVersao: number;
  readonly confiancaClassificacao: number;
  readonly confiancaMinimaCampos: number | null;
  readonly nomeProposto: string;
  readonly destino: DestinoDeRoteamento;
  readonly motivo: MotivoDeRoteamento | null;
  readonly estado: EstadoDocumento;
  /** Preenchido quando o destino é CONFERENCIA. */
  readonly itemDeConferenciaId: string | null;
  readonly agora: Date;
}

export interface ConclusaoSemExtracao {
  readonly documentoId: string;
  readonly estado: EstadoDocumento;
  readonly tipoDocumento: TipoDocumento | null;
  readonly confiancaClassificacao: number | null;
  readonly destino: DestinoDeRoteamento | null;
  readonly motivo: MotivoDeRoteamento | null;
  readonly nomeProposto: string | null;
  readonly itemDeConferenciaId: string | null;
  readonly agora: Date;
}

export interface ProcessamentoRepositorio {
  proximoNumeroDeTentativa(documentoId: string): Promise<number>;

  /**
   * A tentativa é aberta ANTES da chamada ao fornecedor. Se o processo morrer
   * no meio, existe evidência de que a chamada aconteceu e possivelmente foi
   * cobrada. Gravar só no sucesso apagaria justamente os casos que importam.
   */
  abrirTentativa(dados: AberturaDeTentativa): Promise<void>;

  fecharTentativaComSucesso(tentativaId: string, dados: FechamentoComSucesso): Promise<void>;

  fecharTentativaComErro(tentativaId: string, dados: FechamentoComErro): Promise<void>;

  /**
   * A guarda que impede pagar duas vezes pelo mesmo trabalho (RF-M12).
   *
   * A chave inclui prompt e modelo, não só o documento: é o que permite que o
   * reprocessamento intencional funcione (combinação diferente, não bate na
   * guarda) enquanto a reentrega acidental por lease expirado é barrada
   * (combinação idêntica).
   */
  jaProcessadoCom(chave: ChaveDeIdempotencia): Promise<boolean>;

  marcarEmProcessamento(documentoId: string, agora: Date): Promise<void>;

  concluirComSucesso(dados: ConclusaoComSucesso): Promise<void>;

  /** Falha permanente, recusa de conteúdo, tipo desconhecido — sem extração. */
  concluirSemExtracao(dados: ConclusaoSemExtracao): Promise<void>;

  /**
   * A extração atual do documento, ou nulo se ainda não houver.
   *
   * Só a vigente: o histórico é auditoria e não deve poluir a consulta
   * operacional (docs/06, regra 2 do GET).
   */
  extracaoVigente(documentoId: string): Promise<Extracao | null>;
}
