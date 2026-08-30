# ADR-005 — Classificação e extração em duas etapas

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟡 média

## Contexto

O enunciado separa as capacidades: *"identificar o tipo do documento"* e
*"extrair os campos relevantes daquele tipo"*. Os campos dependem do tipo — não
existe extração antes de saber o que é.

São sete tipos, cada um com campos próprios (H2), e os prompts mudarão diversas
vezes no primeiro ano (F-06). Cada chamada custa dinheiro e leva de 5 a 40 s
(F-01, F-02).

## Decisão

Duas chamadas por documento:

1. **Classificação** — prompt genérico (`classificacao@v{n}`), modelo econômico,
   saída `{ tipo, confianca }`.
2. **Extração** — prompt específico do tipo (`{tipo}@v{n}`), modelo forte, schema
   com apenas os campos daquele tipo.

Se a etapa 1 devolver `DESCONHECIDO` ou confiança abaixo do limiar, a etapa 2
**não acontece**.

## Alternativas consideradas

**A. Uma chamada com união discriminada.** O modelo devolve tipo e campos de uma
vez, com schema que cobre os sete tipos.
*A favor:* metade do custo, metade da latência, um prompt só para manter.
*Contra:* o prompt precisa descrever sete conjuntos de campos — fica longo,
ambíguo, e o modelo mistura campos entre tipos (alucinar `empregador` num
comprovante de residência). E, o que pesa mais: **qualquer ajuste no prompt afeta
todos os sete tipos**, contra o fato F-06.

**B. Duas chamadas: classificar, depois extrair.** ✅

**C. Extrair primeiro, inferir o tipo dos campos.**
*Contra:* inverte a dependência. Não se sabe quais campos pedir sem saber o tipo.

**D. Classificação por heurística local** (palavras-chave via OCR barato), IA só
na extração.
*A favor:* elimina uma chamada paga.
*Contra:* exige OCR (dependência nova, fora do escopo — RF-E12), funciona mal em
foto torta de celular (F-08, F-09), e duplica a lógica de classificação em dois
lugares que divergem. Descartada — mas é a alternativa que voltaria à mesa se o
custo da etapa 1 se mostrar relevante.

## Alternativa escolhida

**B.**

## Justificativa

1. **Raio de dano.** Prompts por tipo isolam mudanças. Ajustar contracheque não
   pode quebrar identidade. Contra o fato "os prompts mudarão diversas vezes",
   este é o argumento decisivo.
2. **Economia no caso ruim.** Documento não identificável corta antes da etapa
   cara. Fotos de tela, documentos ilegíveis e arquivos que não são documentos
   (F-11) param na etapa 1.
3. **Modelo por etapa.** Escolher entre sete rótulos é fácil; extrair campo de
   foto torta não é. Etapas separadas permitem modelo econômico numa e forte na
   outra — o que **reduz** boa parte do custo adicional.
4. **Schemas menores e mais precisos.** Um schema por tipo dá menos espaço para o
   modelo inventar campo.
5. **Versionamento independente por tipo** (RNF-70), que só é possível com prompts
   separados.
6. **Rastreabilidade mais fina.** Duas linhas em `tentativa_processamento` por
   documento, com `etapa` — dá para saber se o problema é classificar ou extrair,
   que são problemas com soluções diferentes.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| **Duas chamadas em vez de uma** | O custo real, e está registrado como [Q5](../00-hipoteses-e-perguntas.md). Mitigado por modelo econômico na etapa 1 e pelo corte antecipado no caso ruim |
| Latência ~dobra (até ~80 s) | Irrelevante no assíncrono ([ADR-001](ADR-001-processamento-assincrono.md)); latência é o recurso que sobra |
| Mais prompts para manter (8 em vez de 1) | É o objetivo, não efeito colateral: mais arquivos pequenos e independentes em vez de um grande e frágil |
| Erro de classificação envenena a extração | Confiança de classificação abaixo do limiar já corta ([08](../08-processamento-ia.md)) |

## Reversibilidade

Esta é a decisão **mais fácil de reverter** da lista: fundir as etapas é
reimplementar a porta `ExtratorDeDocumento` com um adaptador que faz uma chamada
só e devolve os dois resultados. Domínio, aplicação, API e banco não mudam — o
campo `etapa` em `tentativa_processamento` passaria a ter um valor `UNICA`.

**Gatilho para reavaliar:** se, com dados reais, a etapa 1 representar mais de 30%
do custo total sem reduzir proporcionalmente as extrações desperdiçadas.
