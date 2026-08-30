# ADR-016 — Retry só para erro transitório, limite de 3, sem circuit breaker

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟡 média

## Contexto

O fornecedor pode retornar erro (F-03) e pode não responder (F-04). Cada tentativa
custa dinheiro (F-02).

Os erros exigem reações **opostas**: `429` pede espera; `500` pede nova tentativa;
`400` de payload inválido é bug nosso, e repetir só repete o bug; e uma resposta
`200` com JSON fora do schema é o caso mais perigoso, porque **parece sucesso**.

Um único campo `erro: string` não permite decidir nada — e é o que a maioria dos
sistemas que integram LLM tem.

## Decisão

**Categorias fechadas de erro**, definidas no domínio e produzidas pelo adaptador:

| Categoria | Retentável? | Destino ao esgotar |
|---|---|---|
| `TIMEOUT` | ✅ | `FALHA_PERMANENTE` |
| `LIMITE_TAXA` | ✅ (respeitando `Retry-After`) | `FALHA_PERMANENTE` |
| `INDISPONIVEL` | ✅ | `FALHA_PERMANENTE` |
| `ERRO_FORNECEDOR` | ✅ | `FALHA_PERMANENTE` |
| `SCHEMA_INVALIDO` | ⚠️ uma repetição | **`AGUARDANDO_CONFERENCIA`** |
| `REQUISICAO_INVALIDA` | ❌ | `FALHA_PERMANENTE` |
| `RECUSA_DE_CONTEUDO` | ❌ | **`AGUARDANDO_CONFERENCIA`** |

- **Máximo 3 tentativas**, backoff exponencial (2 s → 8 s → 32 s) **com jitter**.
- Backoff via `tarefa.visivel_em`, não `sleep` no worker.
- `FALHA_PERMANENTE` é visível e reprocessável — o documento **nunca** é perdido.
- **Sem circuit breaker.**

## Alternativas consideradas

**A. Retry uniforme para qualquer erro.**
*Contra:* repete bug de payload três vezes, pagando três vezes; e insiste contra
uma recusa de política que nunca vai mudar.

**B. Sem retry.**
*Contra:* falha transitória é comum e barata de contornar. Jogaria trabalho humano
para cima de um blip de rede.

**C. Retry por categoria, limitado.** ✅

**D. Retry infinito com backoff.**
*A favor:* o documento sempre acaba processado.
*Contra:* fornecedor com problema permanente vira fatura crescente e uma fila que
nunca drena. **Um retry ilimitado é um orçamento ilimitado.**

**E. C + circuit breaker.**
*A favor:* deixa de martelar um fornecedor caído, economizando tentativas inúteis.
*Contra:* estado compartilhado entre workers (mais uma tabela e mais uma corrida) e
um modo de falha novo — breaker preso aberto rejeitando trabalho depois que o
fornecedor já voltou. **O remédio custa mais que a doença neste volume**: com 3
tentativas, o desperdício máximo por documento já é limitado.

## Alternativa escolhida

**C.** E, em [08](../08-processamento-ia.md), o gatilho declarado para migrar para
**E**: mais de 2.000 documentos/dia **e** instabilidade recorrente do fornecedor.

## Justificativa

1. **Categoria é o que permite decidir.** Enum consultável em vez de texto livre:
   dá para perguntar por SQL "quantos timeouts hoje?" e agir.
2. **`SCHEMA_INVALIDO` como falha, não como resultado ruim.** Resposta `200` com
   JSON malformado é o modo de falha mais perigoso de LLM. Ela nunca vira extração.
   Uma repetição (o modelo às vezes acerta o formato na segunda) e, persistindo, o
   documento vai para **conferência** — não para falha —, porque o documento
   provavelmente está bom e o problema é nosso.
3. **`RECUSA_DE_CONTEUDO` não é retentável e não é falha.** Repetir gasta dinheiro
   para receber a mesma recusa. O caminho certo é o humano, que já existe (R-22).
4. **Três tentativas** cobrem falha transitória real; além disso, a evidência é de
   problema sistêmico (RNF-57).
5. **Jitter é obrigatório.** Sem ele, N workers que falharam juntos voltam juntos e
   martelam o fornecedor no momento em que ele tenta se recuperar.
6. **Backoff no banco, não no worker.** Worker dormindo é worker desperdiçado — e
   um reinício perderia o agendamento.
7. **`FALHA_PERMANENTE` não é o fim.** O documento fica visível na listagem e
   reprocessável por API.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Mapear erros do fornecedor para categorias é trabalho manual por adaptador | ~30 linhas, e é onde mora o conhecimento operacional que de outro modo ficaria implícito |
| Sem breaker, uma queda longa gasta 3 tentativas por documento | Limitado e mensurável. Gatilho declarado para reavaliar |
| 3 tentativas pode ser pouco para instabilidade prolongada | Reprocessamento manual cobre; e é preferível a gastar automaticamente |
| Recuperação em massa depois de uma queda é um script chamando `/reprocessar` | Não é elegante, mas é operável e não exige código novo. Lote é RF-E10 |
