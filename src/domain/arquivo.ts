/**
 * O que o sistema aceita receber, e por quê.
 *
 * A divisão de trabalho aqui é deliberada:
 *   - DETECTAR o tipo real de um arquivo é infraestrutura (lê bytes, usa
 *     biblioteca) e vive em `infrastructure/armazenamento`;
 *   - DECIDIR se aquele tipo é aceitável é regra de negócio e vive aqui.
 *
 * Fato F-11: não há validação alguma do lado de quem envia. Esta é a fronteira
 * de confiança do sistema — validação frouxa aqui é vulnerabilidade, não
 * inconveniência (RNF-15, RNF-19).
 */

export const TIPOS_ACEITOS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'application/pdf': 'pdf',
} as const;

export type MimeAceito = keyof typeof TIPOS_ACEITOS;

/** 25 MB. Fotografia de celular moderna fica entre 3 e 12 MB (fato b). */
export const TAMANHO_MAXIMO_PADRAO_BYTES = 25 * 1024 * 1024;

export type MotivoDeRecusa =
  | 'TIPO_ARQUIVO_NAO_SUPORTADO'
  | 'ARQUIVO_MUITO_GRANDE'
  | 'ARQUIVO_VAZIO';

export type ResultadoDaValidacao =
  | { readonly aceito: true; readonly mimeType: MimeAceito; readonly extensao: string }
  | { readonly aceito: false; readonly motivo: MotivoDeRecusa };

export function ehMimeAceito(mimeType: string): mimeType is MimeAceito {
  return Object.hasOwn(TIPOS_ACEITOS, mimeType);
}

/**
 * A extensão vem SEMPRE do tipo detectado, nunca do nome que a pessoa enviou
 * (F-10, RNF-16). "boleto.pdf.exe" não vira `.exe` aqui.
 */
export function extensaoDe(mimeType: MimeAceito): string {
  return TIPOS_ACEITOS[mimeType];
}

export interface ArquivoParaValidar {
  /** Detectado por magic bytes pela infraestrutura, nunca o declarado pelo cliente. */
  readonly mimeTypeDetectado: string | null;
  readonly tamanhoBytes: number;
  readonly tamanhoMaximoBytes?: number;
}

export function validarArquivo(arquivo: ArquivoParaValidar): ResultadoDaValidacao {
  const maximo = arquivo.tamanhoMaximoBytes ?? TAMANHO_MAXIMO_PADRAO_BYTES;

  // Vazio primeiro: um arquivo de zero byte não tem magic bytes para detectar,
  // e "tipo não suportado" seria uma mensagem enganosa para quem enviou.
  if (arquivo.tamanhoBytes <= 0) {
    return { aceito: false, motivo: 'ARQUIVO_VAZIO' };
  }

  if (arquivo.tamanhoBytes > maximo) {
    return { aceito: false, motivo: 'ARQUIVO_MUITO_GRANDE' };
  }

  // Lista de permissão, nunca de bloqueio: bloqueio é sempre incompleto.
  if (arquivo.mimeTypeDetectado === null || !ehMimeAceito(arquivo.mimeTypeDetectado)) {
    return { aceito: false, motivo: 'TIPO_ARQUIVO_NAO_SUPORTADO' };
  }

  return {
    aceito: true,
    mimeType: arquivo.mimeTypeDetectado,
    extensao: extensaoDe(arquivo.mimeTypeDetectado),
  };
}
