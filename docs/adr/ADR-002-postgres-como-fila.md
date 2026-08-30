# ADR-002 — PostgreSQL também como fila

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟠 alta

## Contexto

[ADR-001](ADR-001-processamento-assincrono.md) exige uma fila. O volume é de 150
documentos/dia, com pico de 800 — cerca de **0,067 tarefa/s na hora mais
carregada** ([13](../13-escalabilidade.md)). São seis ordens de grandeza abaixo do
que qualquer broker moderno considera carga.

Há uma exigência de correção que pesa mais que a de vazão: **criar o documento e
enfileirar o trabalho precisam ser atômicos.** Documento sem tarefa fica parado
para sempre; tarefa sem documento estoura no worker.

## Decisão

A fila é uma tabela `tarefa` no próprio PostgreSQL. O claim usa
`FOR UPDATE SKIP LOCKED` com lease expirável. Fica atrás da porta
`FilaDeTrabalho`.

## Alternativas consideradas

**A. Redis + BullMQ.**
*A favor:* retry, backoff, agendamento, prioridade e painel prontos; muito rápido.
*Contra:* mais um serviço para operar, monitorar e fazer backup. **Redis não
participa da transação do Postgres** — enfileirar depois do commit pode falhar e
perder a tarefa; enfileirar antes pode criar tarefa sem documento. A solução
correta é um *outbox*… que é uma tabela de fila no Postgres. Ou seja: para usar
Redis com correção, é preciso primeiro construir o que a alternativa D já é.
Persistência do Redis exige configuração cuidadosa para não perder trabalho.

**B. SQS / SNS.**
*A favor:* gerenciado, escala infinitamente, sem operação.
*Contra:* mesmo problema transacional, agravado por latência de rede. Amarra a
solução a uma nuvem. Adiciona dependência externa a um sistema que precisa rodar
localmente (RNF-62). E resolve um problema de escala que não temos.

**C. RabbitMQ.**
*Contra:* tudo de A e B, mais operação de broker. Roteamento sofisticado para uma
fila com um tipo de mensagem.

**D. Tabela no PostgreSQL com `SKIP LOCKED`.** ✅

**E. Fila em memória no processo.**
*Contra:* perde tudo ao reiniciar. Viola RNF-02. Descartada de imediato.

## Alternativa escolhida

**D — tabela no PostgreSQL.**

## Justificativa

1. **Atomicidade de graça.** `INSERT documento` + `INSERT tarefa` na mesma
   transação. Nenhuma fila externa oferece isso, e o *outbox* que resolveria é
   exatamente esta tabela.
2. **Uma parte móvel a menos.** Menos operação, menos monitoramento, menos backup,
   menos modo de falha. O avaliador sobe o projeto com um `docker compose up`
   (RNF-62).
3. **`SKIP LOCKED` é a solução correta, não um improviso.** É um recurso feito
   para isso, e o mesmo mecanismo serve à fila de conferência
   ([10](../10-concorrencia.md)) — uma técnica, duas aplicações.
4. **O volume não chega perto de justificar broker.** Postgres faz milhares de
   claims por segundo; precisamos de menos de um.
5. **A porta preserva a saída.** Se a fila caseira deixar de bastar, troca-se o
   adaptador — assumindo o custo do outbox, que fica registrado desde já.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Não vem pronto: claim, lease, backoff e coletor de órfãs são código nosso | ~150 linhas, com teste. E o comportamento fica **explícito**, em vez de escondido em configuração de biblioteca |
| Sondagem em vez de notificação | 1 consulta/s por worker é ruído. Troca por `LISTEN/NOTIFY` acima de ~10 workers ([13](../13-escalabilidade.md)) |
| Sem painel operacional | É uma tabela: `SELECT` responde tudo, e a profundidade da fila é métrica emitida ([11](../11-observabilidade.md)) |
| Fila e dados disputam o mesmo banco | 🟡 risco registrado (R-21). Neste volume, irrelevante |
| Banco vira ponto único de falha | Aceito no MVP; réplica gerenciada em produção |
| Tabela cresce | Expurgo de concluídas ou partição por mês |

**A armadilha clássica desta escolha** é implementar mal o lease e ter tarefas
presas para sempre em worker morto. Está tratada explicitamente em
[10](../10-concorrencia.md), com o coletor de órfãs e o teste de concorrência
(CA10) — porque é a razão pela qual "fila em banco" tem má fama.
