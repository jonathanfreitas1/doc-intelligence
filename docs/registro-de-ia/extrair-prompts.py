#!/usr/bin/env python3
"""
Extrai os prompts humanos da transcricao de uma sessao do Claude Code.

Gera docs/registro-de-ia/prompts/NNN-<slug>.md, um arquivo por prompt, na ordem
cronologica, com o texto exatamente como foi enviado.

Existe versionado no repositorio porque o registro de uso de IA precisa ser
reproduzivel: qualquer pessoa pode rodar o script sobre a mesma transcricao e
obter os mesmos arquivos. Uma lista digitada a mao depois seria, na pratica,
uma reescrita.

Uso:
    python3 extrair-prompts.py <transcricao.jsonl> <diretorio-de-saida>

O que e removido do texto, e por que:
  - blocos <system-reminder>...</system-reminder>: sao injetados pelo harness do
    agente, nao foram escritos pelo humano;
  - registros que ficam vazios apos essa remocao (avisos automaticos de mudanca
    de diretorio, por exemplo), que nao sao prompts.

O que NAO e alterado: nenhuma palavra, pontuacao, acento, quebra de linha ou
erro de digitacao do texto humano.
"""

import json
import re
import sys
import unicodedata
from pathlib import Path

RE_LEMBRETE = re.compile(r"<system-reminder>.*?</system-reminder>", re.DOTALL)
CERCA = "`" * 4


def texto_do_registro(registro):
    """Devolve o texto humano de um registro, ou None se nao for um prompt."""
    if registro.get("type") != "user":
        return None

    conteudo = (registro.get("message") or {}).get("content")
    partes = []

    if isinstance(conteudo, str):
        partes.append(conteudo)
    elif isinstance(conteudo, list):
        for bloco in conteudo:
            if not isinstance(bloco, dict):
                continue
            # Resultado de ferramenta nao e prompt: e a resposta que o proprio
            # agente produziu e devolveu para si mesmo.
            if bloco.get("type") == "tool_result":
                return None
            if bloco.get("type") == "text":
                partes.append(bloco.get("text", ""))

    texto = "\n".join(p for p in partes if p)
    texto = RE_LEMBRETE.sub("", texto).strip()
    return texto or None


def slug(texto, limite=48):
    linha = texto.strip().splitlines()[0] if texto.strip() else "prompt"
    linha = unicodedata.normalize("NFKD", linha)
    linha = linha.encode("ascii", "ignore").decode("ascii").lower()
    linha = re.sub(r"[^a-z0-9]+", "-", linha).strip("-")
    return (linha[:limite].rstrip("-")) or "prompt"


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        return 1

    transcricao = Path(sys.argv[1])
    saida = Path(sys.argv[2])
    saida.mkdir(parents=True, exist_ok=True)

    prompts = []
    with transcricao.open(encoding="utf-8") as fh:
        for linha in fh:
            linha = linha.strip()
            if not linha:
                continue
            try:
                registro = json.loads(linha)
            except json.JSONDecodeError:
                continue
            texto = texto_do_registro(registro)
            if texto:
                prompts.append((registro.get("timestamp"), texto))

    for antigo in saida.glob("*.md"):
        antigo.unlink()

    for numero, (carimbo, texto) in enumerate(prompts, 1):
        nome = "{0:03d}-{1}.md".format(numero, slug(texto))
        cabecalho = [
            "# Prompt {0:03d}".format(numero),
            "",
            "- **Momento (UTC):** {0}".format(carimbo or "nao registrado"),
            "- **Caracteres:** {0}".format(len(texto)),
            "- **Origem:** transcricao `{0}`".format(transcricao.name),
            "",
            "Texto exatamente como foi enviado, sem edicao:",
            "",
            CERCA + "text",
            texto,
            CERCA,
            "",
        ]
        (saida / nome).write_text("\n".join(cabecalho), encoding="utf-8")
        print("  {0}  ({1} caracteres)".format(nome, len(texto)))

    print("\n{0} prompts extraidos para {1}".format(len(prompts), saida))
    return 0


if __name__ == "__main__":
    sys.exit(main())
