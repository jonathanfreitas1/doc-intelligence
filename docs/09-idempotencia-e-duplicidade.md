# 09 — Idempotência e duplicidade

Três problemas diferentes que costumam ser tratados como um só. Separá-los é o
que torna a solução simples.

| Problema | Pergunta | Mecanismo |
|---|---|---|
| **Duplicidade de conteúdo** | Já recebi este documento antes? | Hash SHA-256 + índice único |
| **Idempotência de requisição** | Esta é a mesma requisição repetida por falha de rede? | Header `Idempotency-Key` |
| **Idempotência de execução** | Esta tarefa já foi executada? | Guarda antes da chamada paga |

---

## 9.1 Duplicidade de conteúdo

### Como identificar

**SHA-256 do binário**, calculado durante o upload, em streaming, junto com a
gravação — o arquivo é lido uma vez só.

Por que SHA-256 e não outra coisa:

| Alternativa | Por que não |
|---|---|
| MD5 / SHA-1 | Colisão é construível. Aqui isso não é só teórico: um adversário poderia fazer um documento diferente ocupar o lugar de outro já processado. Custo de usar SHA-256 é irrelevante nesse volume. |
| Nome + tamanho | Nome é lixo (F-10) e tamanho colide o tempo todo. |
| Hash perceptual | Resolve outro problema (ver 9.4) e tem falso positivo — dois RGs diferentes fotografados do mesmo jeito são visualmente parecidos. Falso positivo aqui significa **descartar o documento de outra pessoa**, o que é muito pior que processar duas vezes. |

### Quando a verificação ocorre

**No recebimento, antes de qualquer custo.** Essa é a decisão que importa: a
deduplicação vale dinheiro só se acontecer antes de enfileirar.

```
upload → hash (streaming) → INSERT documento
                                  │
                     violação de unicidade?
                    ┌─────────────┴──────────────┐
                   sim                          não
                    │                            │
        INSERT recebimento              INSERT recebimento
        (foi_duplicata = true)          INSERT tarefa
        SEM tarefa · SEM custo                   │
                    │                            │
              200 + duplicado             202 + Location
```

**A detecção é por violação de índice único, não por `SELECT` prévio.** Um
`SELECT` seguido de `INSERT` tem janela de corrida: dois uploads simultâneos do
mesmo arquivo — que é exatamente o cenário descrito no enunciado, cliente e
atendimento mandando "por precaução" — passam ambos pelo `SELECT` e ambos
inserem. O único árbitro confiável de unicidade é o banco (RNF-42).

Na prática: um `SELECT` rápido primeiro (caminho feliz da duplicata óbvia,
evitando o custo de gravar o blob) **e** o tratamento da violação como rede de
segurança. O `SELECT` é otimização; a garantia é o índice.

### O que acontece no reenvio

1. Nenhum documento novo. Nenhuma tarefa. **Nenhuma chamada ao fornecedor.**
2. Um `recebimento` novo é gravado, com canal, momento e `foi_duplicata = true`.
3. Resposta `200` com o documento existente e `duplicado: true`.
4. Evento de auditoria `DUPLICATA_DETECTADA`.

**Por que gravar o recebimento em vez de simplesmente descartar.** "Este
comprovante foi mandado três vezes em dez minutos" é informação de negócio: pode
significar que o cliente não recebeu confirmação, que o atendimento não confia no
sistema, ou que há um laço em alguma automação. Descartar em silêncio apaga o
sinal. Custa um `INSERT`.

**Por que `200` e não `409`** — ver [06](06-api.md): reenviar é comportamento
esperado, não erro.

### Evitando cobrança desnecessária

Quatro barreiras, em ordem de acionamento:

1. **Hash no recebimento** — a duplicata nunca vira tarefa.
2. **Guarda de idempotência no worker** (9.3) — a tarefa reentregue não vira
   chamada.
3. **Retry limitado** — a falha não vira gasto ilimitado.
4. **Teto diário** (RNF-58) — o bug não vira fatura.

Verificável: CA2 em [15](15-fatia-vertical.md) usa o contador de chamadas do mock
para **provar** que enviar o mesmo arquivo três vezes produz exatamente uma
chamada.

---

## 9.2 Idempotência de requisição

Problema distinto: o cliente enviou, a rede caiu antes da resposta chegar, ele
tenta de novo. O conteúdo é o mesmo, então o hash já resolve — mas o cliente não
sabe disso e não tem como distinguir "criou" de "já existia".

**Header opcional `Idempotency-Key`** (ULID/UUID gerado pelo cliente por
tentativa lógica de envio):

- Gravado em `recebimento.chave_idempotencia`, com índice único **parcial**
  (vários nulos não colidem).
- Se a chave já existe, devolve-se a resposta correspondente ao recebimento
  anterior, sem criar nada.
- Sem a chave, o hash ainda garante que nada duplica — o cliente só perde a
  distinção entre `201`-lógico e `200`.

**Por que opcional.** Torná-lo obrigatório quebraria clientes simples (um `curl`
de teste, um script de importação) sem ganho real, porque o hash já protege o
sistema. A chave melhora a **experiência do cliente**; o hash protege o
**sistema**. São camadas diferentes, com donos diferentes.

⚠️ A chave **não pode conter dado pessoal** (RNF-25) — ela vai para índice e para
log. Documentado no contrato ([06](06-api.md)).

---

## 9.3 Idempotência de execução

A fila é *at-least-once*: worker morto, lease expirado, tarefa reentregue. Sem
guarda, a reentrega é uma segunda cobrança pelo mesmo documento.

**Antes de qualquer chamada paga**, o worker verifica:

```
existe extracao de SUCESSO para
    (documento_id, prompt_id, prompt_hash, modelo_reportado, schema_versao)?
        sim → conclui a tarefa sem chamar o fornecedor
        não → processa
```

A chave inclui **prompt e modelo**, não só o documento. É o que permite que
reprocessamento intencional (prompt novo, modelo novo) funcione: ele não bate na
guarda, porque a combinação é diferente. E é o que impede a reentrega acidental de
cobrar de novo: a combinação é idêntica.

`POST /reprocessar` **ignora a guarda deliberadamente** (RNF-43) — o objetivo é
pagar de novo por um resultado novo. Uma exceção explícita e documentada vale mais
que uma regra que tenta adivinhar a intenção.

**Limitação honesta:** entre "chamei o fornecedor" e "gravei a tentativa" existe
uma janela em que um crash perde a informação. Por isso a tentativa é aberta
**antes** da chamada, com estado `EM_ANDAMENTO` — o custo possivelmente incorrido
fica registrado mesmo sem resultado. É uma janela reduzida, não eliminada.
Eliminá-la exigiria transação distribuída com o fornecedor, o que não existe.

---

## 9.4 O que esta estratégia **não** resolve

**Foto tirada duas vezes do mesmo documento.** Bytes diferentes ⇒ hash diferente
⇒ dois documentos, duas cobranças, dois itens na fila de conferência.

Isso é uma limitação real e ela precisa estar escrita, não escondida. Duas
propostas de evolução, em ordem de recomendação:

### Nível 2 — duplicidade lógica pós-extração (RF-E6) · **recomendado primeiro**

Depois da extração, calcular uma **chave natural** por tipo:

| Tipo | Chave natural |
|---|---|
| Identidade | número do documento |
| Comprovante de residência | CPF/titular + competência (mês) |
| Contracheque | CPF + competência + empregador |
| Contrato | partes + data |

Se a chave já existir, marcar `possivel_duplicata` **sem bloquear** e agrupar os
dois na conferência. Não impede o custo (a extração já aconteceu), mas elimina o
retrabalho humano — que é o custo maior.

**Por que primeiro:** usa dado que já teremos, não tem falso positivo destrutivo
(marca, não descarta), e resolve o incômodo mais visível.

### Nível 3 — hash perceptual (RF-E7) · **só depois de medir**

pHash/dHash da imagem, com limiar de distância, detectando antes da chamada de
IA. Evita o custo, mas:

- tem **falso positivo** — dois documentos diferentes fotografados no mesmo fundo
  podem ficar próximos, e um falso positivo aqui descarta o documento de outra
  pessoa;
- exige calibração com documentos reais;
- não funciona para PDF sem renderizar página.

**Por isso é o último.** Ele só se paga se o padrão real de reenvio for
refotografar — e ninguém sabe se é ([Q3](00-hipoteses-e-perguntas.md)). É a
pergunta 2 da lista de [00](00-hipoteses-e-perguntas.md).

**Como medir sem construir nada:** contar duplicatas exatas detectadas × itens que
a conferência marcar como repetidos. Se o segundo número for muito maior que o
primeiro, o problema é refotografia e o investimento se justifica. Essa medição
sai de graça dos dados que o MVP já grava.

---

## 9.5 Resumo em uma tabela

| Situação | Documento novo? | Tarefa? | Custo de IA? | Resposta |
|---|---|---|---|---|
| Arquivo inédito | ✅ | ✅ | ✅ 1× | `202` |
| Mesmo arquivo reenviado | ❌ | ❌ | ❌ | `200`, `duplicado: true` |
| Mesma `Idempotency-Key` | ❌ | ❌ | ❌ | resposta original |
| Dois uploads simultâneos, mesmo arquivo | ✅ 1 dos 2 | ✅ 1 | ✅ 1× | `202` para um, `200` para o outro |
| Tarefa reentregue (lease expirado) | — | — | ❌ (guarda) | — |
| `POST /reprocessar` | ❌ | ✅ | ✅ **intencional** | `202` |
| Foto refeita do mesmo documento | ✅ | ✅ | ✅ 2× | `202` — **limitação conhecida** |
