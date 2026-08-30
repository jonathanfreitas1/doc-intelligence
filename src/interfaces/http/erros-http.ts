/**
 * Tradução de erro de domínio para HTTP, e o formato único de resposta de erro
 * (docs/06).
 *
 * `codigo` é contrato estável e versionado; `mensagem` é para humano e pode
 * mudar sem aviso. Consumidores internos programam contra o código — e isso
 * está documentado, para que a culpa de quem programar contra a mensagem seja
 * dele.
 *
 * Nada aqui vaza stack trace, mensagem de banco ou eco da entrada.
 */

import { ArquivoRecusado } from '../../application/receber-documento.js';
import { DocumentoNaoEncontrado } from '../../application/consultar-documento.js';
import { CursorInvalido } from '../../application/listar-documentos.js';
import { ArquivoIndisponivel } from '../../application/obter-arquivo.js';
import { ReprocessamentoInvalido } from '../../application/reprocessar-documento.js';
import type { MotivoDeRecusa } from '../../domain/arquivo.js';

export interface CorpoDeErro {
  readonly erro: {
    readonly codigo: string;
    readonly mensagem: string;
    readonly correlationId: string;
    readonly detalhes?: Record<string, unknown>;
  };
}

export interface ErroTraduzido {
  readonly status: number;
  readonly codigo: string;
  readonly mensagem: string;
  readonly detalhes?: Record<string, unknown>;
  /** Erro inesperado merece pilha no log; erro de negócio, não. */
  readonly inesperado: boolean;
}

const POR_MOTIVO_DE_RECUSA: Record<MotivoDeRecusa, { status: number; mensagem: string }> = {
  TIPO_ARQUIVO_NAO_SUPORTADO: {
    status: 415,
    mensagem: 'Tipo de arquivo não suportado. Aceitos: JPEG, PNG, WebP, HEIC e PDF.',
  },
  ARQUIVO_MUITO_GRANDE: {
    status: 413,
    mensagem: 'Arquivo acima do tamanho máximo permitido.',
  },
  ARQUIVO_VAZIO: {
    status: 400,
    mensagem: 'O arquivo enviado está vazio.',
  },
};

/** Erro levantado pela própria borda HTTP, antes de chegar a um caso de uso. */
export class ErroDeRequisicao extends Error {
  readonly status: number;
  readonly codigo: string;
  readonly detalhes: Record<string, unknown> | undefined;

  constructor(
    status: number,
    codigo: string,
    mensagem: string,
    detalhes?: Record<string, unknown>,
  ) {
    super(mensagem);
    this.name = 'ErroDeRequisicao';
    this.status = status;
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
}

export function traduzirErro(erro: unknown): ErroTraduzido {
  if (erro instanceof ErroDeRequisicao) {
    return {
      status: erro.status,
      codigo: erro.codigo,
      mensagem: erro.message,
      ...(erro.detalhes ? { detalhes: erro.detalhes } : {}),
      inesperado: false,
    };
  }

  if (erro instanceof ArquivoRecusado) {
    const { status, mensagem } = POR_MOTIVO_DE_RECUSA[erro.motivo];
    return {
      status,
      codigo: erro.motivo,
      mensagem,
      // O tipo detectado é metadado técnico, não dado pessoal — pode voltar.
      ...(erro.detalhe ? { detalhes: { detectado: erro.detalhe } } : {}),
      inesperado: false,
    };
  }

  if (erro instanceof DocumentoNaoEncontrado) {
    return {
      status: 404,
      codigo: 'DOCUMENTO_NAO_ENCONTRADO',
      mensagem: 'Documento não encontrado.',
      inesperado: false,
    };
  }

  if (erro instanceof ArquivoIndisponivel) {
    // 410, e nao 404: o registro existe, o binario e que nao esta la. A
    // distincao importa para quem consome decidir se reprocessa ou reenvia.
    return {
      status: 410,
      codigo: 'ARQUIVO_INDISPONIVEL',
      mensagem: 'O arquivo original não está disponível.',
      inesperado: false,
    };
  }

  if (erro instanceof ReprocessamentoInvalido) {
    return {
      status: 409,
      codigo: 'ESTADO_INVALIDO',
      mensagem: erro.message,
      detalhes: { estadoAtual: erro.estadoAtual },
      inesperado: false,
    };
  }

  if (erro instanceof CursorInvalido) {
    return {
      status: 400,
      codigo: 'CURSOR_INVALIDO',
      mensagem: erro.message,
      inesperado: false,
    };
  }

  // Qualquer outra coisa é defeito nosso: o cliente recebe o correlationId e
  // nada mais. Detalhe de banco ou pilha jamais atravessa esta fronteira.
  return {
    status: 500,
    codigo: 'ERRO_INTERNO',
    mensagem: 'Erro interno. Informe o correlationId ao suporte.',
    inesperado: true,
  };
}

export function corpoDeErro(traduzido: ErroTraduzido, correlationId: string): CorpoDeErro {
  return {
    erro: {
      codigo: traduzido.codigo,
      mensagem: traduzido.mensagem,
      correlationId,
      ...(traduzido.detalhes ? { detalhes: traduzido.detalhes } : {}),
    },
  };
}
