# -*- coding: utf-8 -*-
"""Gera documentos ficticios para teste manual. Nenhum dado real."""
import io, os, sys

destino = sys.argv[1]
os.makedirs(destino, exist_ok=True)


def preenchimento(n, semente=0):
    return bytes(((i * 31 + semente) % 251) for i in range(max(0, n)))


def escrever(nome, conteudo):
    caminho = os.path.join(destino, nome)
    with open(caminho, "wb") as fh:
        fh.write(conteudo)
    print("  %-42s %8d bytes" % (nome, len(conteudo)))


JPEG = bytes([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46,
              0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00])
PNG = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
             0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52])
EXE = bytes([0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00])

# Nomes como os arquivos chegam de verdade (fato b do enunciado).
escrever("WhatsApp Image 2026-08-30 at 11.16.32.jpeg", JPEG + preenchimento(4000, 1))
escrever("WhatsApp Image 2026-08-30 at 14.02.11.jpeg", JPEG + preenchimento(3500, 2))
escrever("scan0001.pdf", b"%PDF-1.4\n% documento ficticio\n" + preenchimento(3000, 3) + b"\n%%EOF\n")
escrever("IMG_20260830_091233.jpg", JPEG + preenchimento(5000, 4))
escrever("documento (2).png", PNG + preenchimento(2800, 5))

# Casos que o sistema deve RECUSAR.
escrever("boleto.pdf", EXE + preenchimento(900, 6))          # executavel disfarcado
escrever("vazio.jpg", b"")                                    # arquivo vazio
escrever("corrompido.jpg", preenchimento(1500, 7))            # sem assinatura

print("\ngerados em:", destino)
