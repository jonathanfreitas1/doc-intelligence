# ADR-001 — Processamento assíncrono com fila

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🔴 estrutural

## Contexto

Cada chamada ao modelo multimodal leva **5 a 40 segundos** (F-01), e o desenho
com duas etapas ([ADR-005](ADR-005-duas-etapas.md)) pode somar até ~80 s por
documento. O fornecedor pode errar, pode não responder e vai precisar de nova
tentativa (F-03, F-04).

Ao mesmo tempo, o pico é de 800 documentos/dia concentrados entre 9h e 11h
(F-15) — dezenas de requisições simultâneas na mesma janela.

Proxies reversos, balanceadores e clientes HTTP têm timeout padrão de 30 a 60 s.
Uma resposta que leva 80 s não é lenta: é uma resposta que **não chega**.

## Decisão

`POST /v1/documentos` persiste o documento e enfileira o trabalho, respondendo
`202 Accepted` em menos de um segundo. Um processo worker separado consome a
fila e chama o fornecedor. O cliente acompanha por `GET /v1/documentos/{id}`.

A fronteira síncrono/assíncrono fica **exatamente** entre "persistir" e "chamar a
IA".

## Alternativas consideradas

**A. Síncrono puro.** O `POST` chama a IA e devolve o resultado.
*A favor:* API trivial, sem estados intermediários, sem polling.
*Contra:* estoura timeout de infraestrutura; segura conexão e worker do servidor
por até 80 s; no pico, dezenas de conexões presas; quando o cliente desiste e
reenvia, **paga-se duas vezes** pelo mesmo documento; retry vira responsabilidade
do cliente, que vai fazer errado.

**B. Síncrono com espera longa** (`Connection: keep-alive`, SSE, long polling).
*A favor:* o cliente recebe o resultado sem polling.
*Contra:* os mesmos problemas de conexão presa, mais um: exige infraestrutura
tolerante a conexão longa em todo o caminho. Resolve a experiência do cliente e
não resolve nenhum dos problemas de fundo.

**C. Assíncrono com fila.** ✅

**D. Híbrido — espera até N segundos e cai para assíncrono se demorar.**
*A favor:* caminho feliz rápido para o documento fácil.
*Contra:* **duas** semânticas de resposta para o mesmo endpoint, dois caminhos de
código, dois conjuntos de testes — e o cliente precisa tratar os dois de qualquer
jeito. Complexidade dobrada para economizar um polling.

## Alternativa escolhida

**C — assíncrono com fila.**

## Justificativa

1. **É o único desenho em que o timeout de infraestrutura não é um problema.**
2. **Desacopla disponibilidade.** O fornecedor fora do ar vira **atraso**, não
   perda: o recebimento continua funcionando (RNF-01). Em qualquer alternativa
   síncrona, fornecedor fora do ar = API fora do ar.
3. **Retry é responsabilidade do sistema, não do cliente.** No síncrono, o cliente
   reenvia e paga de novo.
4. **Absorve pico.** A fila é o amortecedor. Sem ela, o pico vira erro; com ela,
   vira espera mensurável ([13](../13-escalabilidade.md)).
5. **É irreversível na prática.** Começar síncrono e migrar depois significa
   reescrever API, contrato do cliente e modelo de dados. A escolha precisa ser
   feita agora, e há evidência suficiente para fazê-la.

## Trade-offs aceitos

| Custo | Mitigação |
|---|---|
| O cliente precisa fazer polling | `202` traz `Location`; webhook é evolução (RF-E9) |
| Estados intermediários existem e precisam ser modelados | Máquina de estados explícita no domínio ([07](../07-modelo-de-dados.md)) |
| Novo modo de falha: tarefa presa em worker morto | Lease com expiração + coletor de órfãs ([10](../10-concorrencia.md)) |
| Entrega *at-least-once* ⇒ risco de processar duas vezes | Guarda de idempotência antes da chamada paga ([09](../09-idempotencia-e-duplicidade.md)) |
| Dois processos para operar em vez de um | Mesmo artefato, dois pontos de entrada ([05](../05-arquitetura.md)) |
| Depurar fluxo assíncrono é mais difícil | `correlation_id` atravessando a fronteira ([11](../11-observabilidade.md)) |

**O que este ADR não resolve:** a latência percebida continua sendo de 5 a 40 s. O
assíncrono não deixa o fornecedor mais rápido — ele só impede que a lentidão do
fornecedor derrube o sistema.
