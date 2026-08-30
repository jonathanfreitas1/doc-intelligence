/**
 * O resultado estruturado de um documento.
 *
 * Imutável e versionada (ADR-008): correção humana não sobrescreve, cria uma
 * versão nova. É o que torna respondível a pergunta que define o sucesso do
 * produto — quantos documentos auto-aprovados um humano depois corrigiu.
 */

import type { TipoDocumento } from './tipo-documento.js';

export type OrigemDaExtracao = 'IA' | 'HUMANA';

export interface Extracao {
  readonly id: string;
  readonly documentoId: string;
  readonly versao: number;
  readonly vigente: boolean;
  readonly origem: OrigemDaExtracao;
  readonly tipoDocumento: TipoDocumento;
  readonly campos: Readonly<Record<string, string | null>>;
  /** Nulo quando a origem é humana: pessoa não tem confiança probabilística. */
  readonly confiancaPorCampo: Readonly<Record<string, number>> | null;
  readonly schemaVersao: number;
  readonly criadaEm: Date;
}
