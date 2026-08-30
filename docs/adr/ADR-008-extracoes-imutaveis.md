# ADR-008 — Extrações imutáveis e versionadas

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟠 alta

## Contexto

Um documento pode ter seu resultado produzido mais de uma vez:

- reprocessamento após mudança de prompt (F-06) ou de modelo (F-05);
- correção humana na conferência (F-16);
- reprocessamento após falha permanente.

E há uma pergunta que o produto **precisa** conseguir responder, sob pena de não
se saber se ele funciona: **quantos documentos auto-aprovados um humano depois
corrigiu?** — a taxa de erro real do modelo ([Q1](../00-hipoteses-e-perguntas.md),
R-17).

## Decisão

A tabela `extracao` é **append-only**. Nenhum `UPDATE` em `campos`.

- Cada resultado novo é uma linha nova, com `versao` incremental.
- `vigente` marca a atual, garantido por **índice único parcial**
  `unique (documento_id) where vigente`.
- `origem` distingue `IA` de `HUMANA`.
- `confianca_por_campo` é nula quando a origem é humana — pessoa não tem confiança
  probabilística, e preencher um número ali seria mentira no dado.

## Alternativas consideradas

**A. Sobrescrever a extração** (`UPDATE campos`).
*A favor:* uma linha por documento, consulta trivial.
*Contra:* o que a IA disse é **perdido para sempre**. Sem isso, a pergunta central
do produto fica permanentemente sem resposta. E reprocessar destruiria a correção
humana.

**B. Sobrescrever, guardando o anterior em uma tabela de histórico.**
*A favor:* consulta operacional simples, histórico preservado.
*Contra:* dois lugares onde a mesma informação vive, com formatos que divergem com
o tempo; a promoção "atual → histórico" é código que pode falhar; e consultar
"todas as versões" exige unir duas tabelas com esquemas diferentes.

**C. Append-only com `vigente`.** ✅

**D. Append-only sem `vigente`, usando `MAX(versao)`.**
*A favor:* uma coluna a menos.
*Contra:* a vigente **nem sempre é a de maior versão** — se a IA reprocessar
depois de uma correção humana, a versão maior é a da IA e a vigente deve
continuar sendo a humana ([06](../06-api.md), regra 3 do reprocessamento).
`MAX(versao)` embutiria uma regra de negócio errada em cada consulta.

## Alternativa escolhida

**C.**

## Justificativa

1. **Torna respondível a pergunta que define o sucesso do produto.** Comparar
   extrações `IA` e `HUMANA` do mesmo documento dá a taxa de erro real. Com
   sobrescrita, essa informação nunca existiu.
2. **Trabalho humano não é descartado por automação.** Um reprocessamento entra
   como versão nova sem tomar o lugar da correção humana vigente.
3. **Auditoria de verdade** (RNF-37): a sequência completa de estados do dado fica
   preservada, com autor e momento.
4. **`vigente` explícito** permite regras de promoção não triviais sem espalhar
   lógica pelas consultas.
5. **A garantia é do banco.** Índice único parcial impede duas vigentes mesmo com
   bug de concorrência — que é a diferença entre um invariante e uma esperança.
6. **Comparar modelos fica trivial** (RNF-67): rodar dois modelos é ter duas
   extrações, uma vigente.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Mais linhas na tabela | 1 a 3 por documento. A ×10, ~24 mil/dia. Trivial |
| Toda consulta precisa filtrar `vigente` | Encapsulado no repositório; o resto do código nunca escreve esse filtro |
| A promoção entre versões é código com regra | É a regra 3 de [06](../06-api.md) — está documentada e testada, e é exatamente o que a alternativa D esconderia |
| **Dado pessoal fica preservado indefinidamente, inclusive versões descartadas** | ⚠️ Tensão real com minimização e expurgo (RNF-28). Registrada: o expurgo, quando existir, precisa apagar **todas** as versões, não só a vigente |

O último item é importante e fácil de esquecer: imutabilidade e direito de
eliminação estão em tensão. A resposta não é abrir mão da auditoria — é garantir
que a rotina de expurgo saiba que existe mais de uma versão.
