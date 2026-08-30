import { describe, expect, it } from 'vitest';

import { TAMANHO_MAXIMO_PADRAO_BYTES, ehMimeAceito, extensaoDe, validarArquivo } from './arquivo.js';

describe('tipos aceitos', () => {
  it('aceita fotografia de celular e PDF, que é o que o escritório recebe', () => {
    for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']) {
      expect(ehMimeAceito(mime)).toBe(true);
    }
  });

  it('recusa qualquer coisa fora da lista de permissão', () => {
    for (const mime of ['application/zip', 'application/x-msdownload', 'text/html', 'video/mp4']) {
      expect(ehMimeAceito(mime)).toBe(false);
    }
  });

  it('deriva a extensão do tipo detectado, e não do nome enviado', () => {
    expect(extensaoDe('image/jpeg')).toBe('jpg');
    expect(extensaoDe('application/pdf')).toBe('pdf');
  });
});

describe('validarArquivo (RF-M2)', () => {
  const jpeg = { mimeTypeDetectado: 'image/jpeg', tamanhoBytes: 4_000_000 };

  it('aceita um arquivo comum', () => {
    const r = validarArquivo(jpeg);
    expect(r).toMatchObject({ aceito: true, mimeType: 'image/jpeg', extensao: 'jpg' });
  });

  it('recusa arquivo vazio antes de reclamar do tipo', () => {
    // Zero byte não tem magic bytes para detectar; dizer "tipo não suportado"
    // seria uma mensagem enganosa para quem enviou.
    const r = validarArquivo({ mimeTypeDetectado: null, tamanhoBytes: 0 });
    expect(r).toEqual({ aceito: false, motivo: 'ARQUIVO_VAZIO' });
  });

  it('recusa acima do limite', () => {
    const r = validarArquivo({ ...jpeg, tamanhoBytes: TAMANHO_MAXIMO_PADRAO_BYTES + 1 });
    expect(r).toEqual({ aceito: false, motivo: 'ARQUIVO_MUITO_GRANDE' });
  });

  it('aceita exatamente no limite', () => {
    const r = validarArquivo({ ...jpeg, tamanhoBytes: TAMANHO_MAXIMO_PADRAO_BYTES });
    expect(r.aceito).toBe(true);
  });

  it('respeita um limite menor quando informado', () => {
    const r = validarArquivo({ ...jpeg, tamanhoBytes: 500, tamanhoMaximoBytes: 400 });
    expect(r).toEqual({ aceito: false, motivo: 'ARQUIVO_MUITO_GRANDE' });
  });

  it('recusa quando o tipo não pôde ser detectado', () => {
    // Arquivo corrompido, que o fato F-11 garante que vai chegar.
    const r = validarArquivo({ mimeTypeDetectado: null, tamanhoBytes: 1_000 });
    expect(r).toEqual({ aceito: false, motivo: 'TIPO_ARQUIVO_NAO_SUPORTADO' });
  });

  it('ignora o tipo declarado: só o detectado importa', () => {
    // O ".pdf" no nome não tem voto nenhum aqui — quem decide são os bytes.
    const r = validarArquivo({ mimeTypeDetectado: 'application/x-msdownload', tamanhoBytes: 900 });
    expect(r).toEqual({ aceito: false, motivo: 'TIPO_ARQUIVO_NAO_SUPORTADO' });
  });
});
