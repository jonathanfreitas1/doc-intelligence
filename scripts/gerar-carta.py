# -*- coding: utf-8 -*-
"""Gera a carta de fechamento com a formatacao pedida no enunciado:
Roboto 11, entrelinha 1,15, 6 pt entre paragrafos, texto justificado."""

import os
import sys

from reportlab.lib.enums import TA_JUSTIFY, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

FONTES = os.path.expanduser("~/.fontes-carta")
pdfmetrics.registerFont(TTFont("Roboto", os.path.join(FONTES, "Roboto-Regular.ttf")))
pdfmetrics.registerFont(TTFont("Roboto-Bold", os.path.join(FONTES, "Roboto-Bold.ttf")))
pdfmetrics.registerFont(TTFont("Roboto-Italic", os.path.join(FONTES, "Roboto-Italic.ttf")))
pdfmetrics.registerFontFamily("Roboto", normal="Roboto", bold="Roboto-Bold", italic="Roboto-Italic")

CORPO = ParagraphStyle(
    "corpo",
    fontName="Roboto",
    fontSize=11,
    leading=11 * 1.15,      # entrelinha 1,15
    spaceAfter=6,           # 6 pt entre paragrafos
    alignment=TA_JUSTIFY,   # justificado
)

TITULO = ParagraphStyle(
    "titulo", parent=CORPO, fontName="Roboto-Bold", fontSize=14,
    leading=14 * 1.15, spaceAfter=2, alignment=TA_LEFT,
)

SUBTITULO = ParagraphStyle(
    "subtitulo", parent=CORPO, fontSize=9.5, leading=9.5 * 1.15,
    spaceAfter=10, alignment=TA_LEFT, textColor="#555555",
)

SECAO = ParagraphStyle(
    "secao", parent=CORPO, fontName="Roboto-Bold", fontSize=11.5,
    leading=11.5 * 1.15, spaceBefore=8, spaceAfter=3, alignment=TA_LEFT,
)

TEXTO = [
    (TITULO, "DOC Intelligence — carta de fechamento"),
    (SUBTITULO, "Jonathan Freitas &nbsp;·&nbsp; Trilha A (back-end) &nbsp;·&nbsp; 30 de agosto de 2026"),

    (SECAO, "1. O que ficou de fora, e por quê"),
    (CORPO,
     "A ausência mais significativa é a <b>fila de conferência humana</b>. Ela está projetada por "
     "completo — incluindo a estratégia para os dois conferentes simultâneos do fato (g) — e não tem "
     "uma linha de código. A razão é de recorte: a Trilha A define a fatia como receber, processar, "
     "gravar e consultar, e uma API de conferência sem tela seria funcionalidade pela metade. "
     "Preferi o desenho completo e nenhum código a meio produto. O mecanismo que ela usaria, porém, "
     "está implementado e testado: é o mesmo <i>SKIP LOCKED</i> com <i>lease</i> que arbitra a fila "
     "dos workers, provado com quatro workers disputando cem tarefas."),
    (CORPO,
     "Também ficaram fora o adaptador do fornecedor real — o dublê é autorizado pelo enunciado, e a "
     "decisão de enviar RG, contracheque e laudo médico a um terceiro precisa de um dono fora da "
     "engenharia —, a ingestão de WhatsApp e e-mail (todos os canais viram clientes do mesmo "
     "<i>POST</i>, e nada disso muda o núcleo), interface de usuário, detecção de duplicata "
     "quase-igual, <i>circuit breaker</i>, métricas, multi-tenant, criptografia de coluna e política "
     "de retenção. Cada item está registrado com o gatilho observável que o tornaria necessário."),
    (CORPO,
     "Duas lacunas eu destacaria a quem for operar isto. Não há <b>registro formal de quem acessou "
     "cada documento</b>: existe o evento de auditoria, falta o controle — e para dado sensível, "
     "saber quem acessou costuma importar mais que impedir o acesso. E a <b>confiança que o modelo "
     "reporta não é calibrada</b>, o que torna a amostragem de auditoria a evolução mais urgente da "
     "lista. Sem ela ninguém sabe a taxa real de erro, e um sistema com 95% de aprovação automática "
     "e 8% de erro silencioso é pior que o processo manual que ele substitui."),

    (SECAO, "2. O que quebra primeiro se o volume for multiplicado por dez"),
    (CORPO,
     "Oito mil documentos em dia de pico, com 4.800 concentrados entre 9h e 11h, dão 0,67 documento "
     "por segundo. A 25 segundos por documento, são 120 mil segundos de trabalho numa janela de "
     "7.200 — algo entre dezessete e vinte workers."),
    (CORPO,
     "<b>O primeiro gargalo não é nosso</b>: é a vazão e a quota do fornecedor de IA, e o custo. "
     "Vinte chamadas concorrentes sustentadas por duas horas, dezesseis mil chamadas por dia. O "
     "sintoma aparece como <i>429</i> subindo na tabela de tentativas, com a fila crescendo enquanto "
     "os workers esperam o <i>backoff</i>. A resposta é contratual antes de ser técnica, e nenhuma "
     "arquitetura interna conserta isso."),
    (CORPO,
     "O primeiro gargalo interno é o <b>armazenamento</b>: 40 GB por dia, e o disco local impede uma "
     "segunda instância da API, porque duas não compartilham volume. A troca por S3 já está prevista "
     "atrás da porta e custa um adaptador. Mas a evolução seguinte — upload direto por URL "
     "pré-assinada, para tirar 27 Mbps do caminho da aplicação — é a que mais dói, porque "
     "<b>quebra a deduplicação por hash no recebimento</b>: o hash deixaria de ser calculado antes de "
     "enfileirar, e toda a economia do ADR-007 precisaria de outro desenho. É a mudança que eu menos "
     "subestimaria no planejamento."),
    (CORPO,
     "O banco é o último a sofrer — e isso é o argumento contra tê-lo trocado por algo “mais "
     "escalável” no começo."),

    (SECAO, "3. Qual das minhas decisões eu menos defenderia hoje"),
    (CORPO,
     "Separar classificação e extração em <b>duas chamadas</b> ao fornecedor (ADR-005)."),
    (CORPO,
     "Justifiquei pelo raio de dano: com prompts por tipo, ajustar contracheque não pode quebrar "
     "identidade — e o enunciado diz que os prompts mudarão diversas vezes no primeiro ano. O "
     "argumento é bom. O problema é que <b>ele não exige duas chamadas</b>: dá para manter um prompt "
     "por tipo e ainda assim fazer uma chamada só, com união discriminada na saída. Ou seja, paguei o "
     "dobro de chamadas por um benefício que poderia ter obtido de graça."),
    (CORPO,
     "A segunda justificativa que usei — cortar antes da extração quando o tipo é desconhecido — só "
     "compensa se a taxa de <i>DESCONHECIDO</i> for alta, e eu não medi. Nem tinha como, com um "
     "dublê. Registrei o custo abertamente e deixei a alternativa documentada, mas hoje eu inverteria "
     "o padrão: uma chamada, e duas apenas se a medição mostrar que vale."),
    (CORPO,
     "Em segundo lugar ficam os <b>limiares de confiança</b>. Escolhi 0,85 para classificação e 0,80 "
     "para campo, com valores mais altos para identidade e laudo, e chamei isso de “chute honesto” na "
     "documentação. Continua sendo honesto, e continua sendo chute."),

    (SECAO, "4. Quanto tempo isso tudo levou"),
    (CORPO,
     "<b>Cerca de seis horas</b>, num único dia. Dessas, três horas e quarenta e cinco minutos "
     "foram de trabalho contínuo com o agente — das 15h27 às 19h10, o intervalo entre o primeiro "
     "prompt e o último commit —, com aproximadamente uma hora dedicada à especificação <b>antes "
     "de qualquer código</b> e o restante nas nove etapas de implementação. As pouco mais de duas "
     "horas seguintes foram revisão do que havia sido produzido e testes manuais da API, que é "
     "onde encontrei coisas que a suíte não pegava."),
    (CORPO,
     "O resultado são 41 commits, cerca de 18 mil linhas versionadas e 240 testes — 147 unitários "
     "que rodam em meio segundo sem infraestrutura, e 93 de integração contra PostgreSQL real."),
    (CORPO,
     "Trabalhei com Claude Code o tempo todo, e o registro está no repositório: os prompts na íntegra "
     "e em ordem, a instrução do agente e um relato do que ele errou. Entre os erros, um travamento "
     "que passou por <i>lint</i> e <i>typecheck</i> e só apareceu como suíte pendurada, e um commit "
     "único que violou um requisito explícito — porque comecei a trabalhar a partir do enunciado "
     "colado, antes de ler o documento original."),
    (CORPO,
     "A especificação foi escrita antes e não foi alterada em silêncio: as nove divergências que a "
     "implementação produziu estão registradas em <i>docs/DIVERGENCIAS.md</i>, com o que o documento "
     "dizia, o que foi feito e por quê. Ao escrever a última delas, notei um padrão que me deixou "
     "mais tranquilo: das três portas que acrescentei além das previstas, nenhuma foi flexibilidade "
     "especulativa — todas apareceram por uma exigência que a própria especificação já fazia em "
     "outro documento."),
    (CORPO,
     "Fico à disposição para discutir qualquer decisão daqui, sobretudo as que registrei como "
     "hipótese: o padrão de nomenclatura, os campos de cada tipo e se um PDF de várias páginas é um "
     "documento ou vários — esta última é a que mais mudaria o modelo de dados."),
]


def gerar(destino):
    doc = SimpleDocTemplate(
        destino,
        pagesize=A4,
        leftMargin=2.5 * cm, rightMargin=2.5 * cm,
        topMargin=2.2 * cm, bottomMargin=2.2 * cm,
        title="DOC Intelligence — carta de fechamento",
        author="Jonathan Freitas",
    )

    historia = []
    for estilo, texto in TEXTO:
        historia.append(Paragraph(texto, estilo))
    historia.append(Spacer(1, 2))

    doc.build(historia)
    print("gerado:", destino)


if __name__ == "__main__":
    gerar(sys.argv[1])
