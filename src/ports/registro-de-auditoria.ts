/**
 * A trilha de auditoria.
 *
 * NÃO é log de aplicação, e a distinção é deliberada (docs/11 §11.1):
 *
 *   log        — operacional, efêmero, vai para ferramenta externa, e por isso
 *                nunca pode conter dado pessoal;
 *   auditoria  — dado de negócio, permanente, fica no banco, e PODE conter
 *                dado pessoal quando essa é justamente a finalidade (o antes e
 *                o depois de uma correção humana).
 *
 * A consequência prática: esta tabela entra no escopo de criptografia e
 * retenção em produção (RNF-21, RNF-28), e nunca deve ser exportada para
 * ferramenta de log.
 */

export type TipoDeAtor = 'SISTEMA' | 'USUARIO' | 'API_KEY';

/** Nomes fechados. Ação em texto livre não é consultável nem agregável. */
export type AcaoAuditada =
  | 'DOCUMENTO_RECEBIDO'
  | 'DUPLICATA_DETECTADA'
  | 'PROCESSAMENTO_CONCLUIDO'
  | 'PROCESSAMENTO_FALHOU'
  | 'DOCUMENTO_ROTEADO_PARA_CONFERENCIA'
  | 'REPROCESSAMENTO_SOLICITADO'
  | 'ARQUIVO_ACESSADO'
  | 'EXTRACAO_CORRIGIDA';

export interface EventoParaAuditar {
  readonly id: string;
  readonly entidade: 'documento' | 'extracao';
  readonly entidadeId: string;
  readonly acao: AcaoAuditada;
  readonly ator: string;
  readonly atorTipo: TipoDeAtor;
  readonly dadosAntes?: Readonly<Record<string, unknown>> | null;
  readonly dadosDepois?: Readonly<Record<string, unknown>> | null;
  readonly motivo?: string | null;
  readonly correlationId: string;
  readonly ocorridoEm: Date;
}

export interface RegistroDeAuditoria {
  /**
   * Append-only: sem update, sem delete.
   *
   * Nunca lança. Auditoria que derruba a operação principal transforma um
   * problema de observabilidade em indisponibilidade — o que é pior. A falha
   * vira um evento de log em nível de erro.
   */
  registrar(evento: EventoParaAuditar): Promise<void>;
}
