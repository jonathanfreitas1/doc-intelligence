/**
 * Arquivos fictícios para teste.
 *
 * O enunciado é explícito: nenhum dado real de cliente, de pessoa física ou do
 * escritório. Nada aqui vem de documento real — são bytes montados a partir
 * das assinaturas de cada formato, com preenchimento determinístico.
 *
 * São arquivos com cabeçalho VÁLIDO, o suficiente para exercitar a detecção
 * por magic bytes. Não são imagens que um visualizador abriria, e não
 * precisam ser: o que testamos aqui é o reconhecimento do formato e o cálculo
 * do hash, não decodificação.
 */

/** Preenchimento determinístico: o mesmo tamanho gera sempre os mesmos bytes. */
function preenchimento(tamanho: number, semente = 0): Buffer {
  const buffer = Buffer.alloc(Math.max(0, tamanho));
  for (let i = 0; i < buffer.length; i += 1) {
    buffer[i] = (i * 31 + semente) % 251;
  }
  return buffer;
}

function comAssinatura(assinatura: Buffer, tamanhoTotal: number, semente: number): Buffer {
  const corpo = preenchimento(Math.max(0, tamanhoTotal - assinatura.length), semente);
  return Buffer.concat([assinatura, corpo]);
}

/** SOI + APP0/JFIF — o que a detecção por magic bytes procura num JPEG. */
export function jpegFicticio(tamanhoBytes = 2_048, semente = 1): Buffer {
  const assinatura = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00,
  ]);
  return comAssinatura(assinatura, tamanhoBytes, semente);
}

export function pngFicticio(tamanhoBytes = 2_048, semente = 2): Buffer {
  const assinatura = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  return comAssinatura(assinatura, tamanhoBytes, semente);
}

export function webpFicticio(tamanhoBytes = 2_048, semente = 3): Buffer {
  const assinatura = Buffer.concat([
    Buffer.from('RIFF', 'ascii'),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
    Buffer.from('WEBPVP8 ', 'ascii'),
  ]);
  return comAssinatura(assinatura, tamanhoBytes, semente);
}

export function pdfFicticio(tamanhoBytes = 2_048, semente = 4): Buffer {
  const cabecalho = Buffer.from('%PDF-1.4\n% documento ficticio de teste\n', 'ascii');
  const rodape = Buffer.from('\n%%EOF\n', 'ascii');
  const meio = preenchimento(Math.max(0, tamanhoBytes - cabecalho.length - rodape.length), semente);
  return Buffer.concat([cabecalho, meio, rodape]);
}

/** Executável do Windows — o caso "boleto.pdf" que na verdade é um .exe (F-11). */
export function executavelFicticio(tamanhoBytes = 1_024): Buffer {
  const assinatura = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
  return comAssinatura(assinatura, tamanhoBytes, 5);
}

/** Bytes sem assinatura reconhecível: arquivo corrompido, que o fato F-11 garante que vai chegar. */
export function lixoFicticio(tamanhoBytes = 1_024): Buffer {
  return preenchimento(tamanhoBytes, 7);
}

/** Nomes de arquivo como chegam do WhatsApp e de scanners (fato b). */
export const NOMES_TIPICOS = [
  'WhatsApp Image 2026-08-30 at 11.16.32.jpeg',
  'WhatsApp Image 2026-08-11 at 09.12.33.jpeg',
  'scan0001.pdf',
  'IMG_20260830_091233.jpg',
  'documento (2).pdf',
] as const;
