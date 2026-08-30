# 10 — Concorrência

Três concorrências distintas. Tratá-las como um problema só é o caminho para um
lock global que serializa tudo.

| # | Concorrência | Quem disputa | Mecanismo | MVP? |
|---|---|---|---|---|
| 1 | Fila de trabalho | N workers | `FOR UPDATE SKIP LOCKED` + lease | ✅ |
| 2 | Ingestão | Uploads simultâneos do mesmo arquivo | Índice único | ✅ |
| 3 | Fila de conferência | 2 conferentes | Reserva atômica + lock otimista | ❌ projetado |

---

## 10.1 Vários workers na mesma fila

### O mecanismo

```sql
UPDATE tarefa
   SET estado         = 'EM_EXECUCAO',
       reservada_por  = $worker,
       reservada_ate  = now() + interval '5 minutes',
       tentativas     = tentativas + 1,
       atualizada_em  = now()
 WHERE id IN (
       SELECT id FROM tarefa
        WHERE estado = 'PENDENTE'
          AND visivel_em <= now()
        ORDER BY prioridade DESC, criada_em
        FOR UPDATE SKIP LOCKED
        LIMIT $lote
 )
RETURNING *;
```

`SKIP LOCKED` faz cada worker **pular** as linhas que outro já travou, em vez de
esperar por elas. Sem isso, N workers formam fila atrás da mesma linha e a
concorrência vira serialização com passos extras.

Tudo em uma instrução: seleção, trava e marcação. Não há janela entre "escolhi" e
"reservei".

**Lote (`LIMIT`).** No MVP, 1. Reivindicar em lote reduz idas ao banco, mas
aumenta o trabalho perdido quando o worker morre (todo o lote espera o lease
expirar). Com 20 s por documento, o custo de uma ida ao banco é irrelevante — não
há motivo para pagar o risco.

**Sondagem.** Intervalo de 1 s quando a fila esvazia, imediato enquanto houver
trabalho. Uma consulta por segundo por worker é ruído para o Postgres. No cenário
×10, com ~20 workers, troca-se por `LISTEN/NOTIFY` ([13](13-escalabilidade.md)) —
mudança de adaptador, não de arquitetura.

### O lease e o coletor de órfãs

Worker morto (deploy, OOM, máquina reiniciada) deixa a tarefa `EM_EXECUCAO` para
sempre — o modo de falha clássico de fila caseira, e o motivo pelo qual muita
gente conclui que "fila em banco não funciona".

Um passo periódico devolve as expiradas:

```sql
UPDATE tarefa
   SET estado = 'PENDENTE', reservada_por = NULL, reservada_ate = NULL,
       visivel_em = now()
 WHERE estado = 'EM_EXECUCAO' AND reservada_ate < now();
```

Lease de 5 min contra prazo total de 120 s ([08](08-processamento-ia.md)): a
margem é grande de propósito, para que só expire quando o worker de fato morreu, e
não porque estava lento. **Expirar cedo demais causa processamento duplo** — que a
guarda de idempotência ([09](09-idempotencia-e-duplicidade.md)) neutraliza, mas
prevenir é melhor.

O incremento de `tentativas` acontece **no claim**, não na conclusão. Assim, uma
tarefa que derruba o worker repetidamente (documento venenoso) esgota as
tentativas e para, em vez de matar workers para sempre.

### Garantia e teste

*At-least-once*, não *exactly-once* — que não existe em sistema distribuído. A
propriedade real do sistema é: **entrega ao menos uma vez, executa efeito colateral
uma vez**, garantido pela guarda de idempotência.

Verificável (CA10): 4 workers, 100 tarefas, cada uma executada exatamente uma vez.

---

## 10.2 Uploads simultâneos do mesmo arquivo

Cliente e atendimento mandam o mesmo comprovante ao mesmo tempo. `SELECT` seguido
de `INSERT` deixa os dois passarem.

Resolvido pelo índice único em `hash_conteudo`: um insere, o outro recebe violação,
e o adaptador **trata a violação como caminho normal** — busca o documento
existente e devolve `200`. Detalhes em [09](09-idempotencia-e-duplicidade.md).

Vale nomear o antipadrão evitado: não há lock de aplicação, não há mutex, não há
"tabela de locks". A restrição do banco já é o lock, e é o único que funciona com
múltiplas instâncias da API.

---

## 10.3 A fila de conferência com duas pessoas

O cenário do enunciado: duas pessoas do atendimento abrem a fila ao mesmo tempo.

### Os dois danos

1. **Trabalho duplicado.** As duas conferem o mesmo documento. Desperdício
   irritante, mas visível.
2. **Escrita perdida.** As duas salvam; a segunda sobrescreve a primeira sem que
   ninguém perceba. **Este é o dano grave**, porque é silencioso e produz dado
   errado com aparência de dado conferido.

### Alternativas consideradas

| Alternativa | Como funciona | Por que não / por que sim |
|---|---|---|
| **A. Nada** | Lista aberta, todos editam | Ambos os danos. Descartada. |
| **B. Só lock otimista** | Ambas abrem; a segunda a salvar leva `409` | Evita o dano 2, **não** evita o 1 — e o conflito aparece depois de 3 minutos de trabalho jogado fora. Frustrante o bastante para as pessoas passarem a evitar o sistema. |
| **C. Lock pessimista por seleção** | Quem abre, trava | Melhor, mas ainda há corrida entre ver a lista e abrir; e trava presa quando alguém fecha o navegador. |
| **D. Fila com reserva** ✅ | Não se escolhe: pede-se "o próximo", e o sistema entrega **reservando atomicamente** | Elimina o dano 1 **por construção** — duas pessoas nunca recebem o mesmo item, porque nunca escolhem. |
| **E. Partição por pessoa** | Item par para A, ímpar para B | Elimina a colisão e cria desbalanceamento: quem tem itens difíceis fica para trás e o trabalho não se redistribui. Descartada. |

**Escolha: D como mecanismo primário + B como rede de segurança.**

D resolve o caso normal por construção. B cobre o caso de borda que D sozinho não
cobre: a reserva expirou (a pessoa foi almoçar), o item voltou para a fila, outra
pessoa pegou, e a primeira volta e tenta salvar. Sem lock otimista, a primeira
sobrescreve o trabalho da segunda.

### O mecanismo

```sql
-- POST /v1/conferencia/proximo
UPDATE item_conferencia
   SET estado = 'RESERVADO',
       reservado_por  = $usuario,
       reservado_ate  = now() + interval '15 minutes'
 WHERE id = (
       SELECT id FROM item_conferencia
        WHERE estado = 'PENDENTE'
           OR (estado = 'RESERVADO' AND reservado_ate < now())
        ORDER BY prioridade DESC, criado_em
        FOR UPDATE SKIP LOCKED
        LIMIT 1
 )
RETURNING *;
```

Mesma técnica da fila de workers — e é por isso que ela **está implementada e
testada no MVP**, ainda que aplicada à outra fila. A técnica está exercitada; só
falta a segunda aplicação.

Salvamento com lock otimista:

```
PATCH /v1/documentos/{id}/extracao
If-Match: "3"        ← versão que o conferente carregou

UPDATE ... WHERE id = $id AND versao = 3
   0 linhas afetadas → 409 CONFLITO_DE_VERSAO, com o estado atual no corpo
```

O corpo do `409` traz o estado atual para que a interface possa mostrar o que
mudou, em vez de só dizer "conflito" e perder o trabalho da pessoa.

### Decisões de produto embutidas

- **Reserva de 15 min**, renovável (`POST /conferencia/{id}/renovar`) — a
  interface renova em segundo plano enquanto a aba está aberta. Curta demais
  interrompe quem está trabalhando; longa demais trava a fila quando alguém
  esquece a aba aberta.
- **Liberação explícita** (`/liberar`) para quem desiste: devolve o item na hora,
  sem esperar 15 min.
- **Sem escolha de item.** Decisão de produto deliberada: escolher da lista traz
  de volta a colisão e incentiva "escolher os fáceis", deixando os difíceis
  envelhecendo na fila.
- **Reserva expirada é registrada.** Um item reservado e abandonado três vezes é
  um documento que ninguém consegue conferir — sinal de que precisa de outro
  tratamento.

### Por que não está no MVP

[Q6](00-hipoteses-e-perguntas.md). A Trilha A define a fatia como
`receber → processar → persistir → consultar`. Implementar meia conferência (API
sem tela) seria código sem usuário — e o enunciado é explícito: uma fatia pequena
e completa vale mais que várias incompletas.

O que **está** no MVP e sustenta essa fatia futura: a tabela `item_conferencia`, o
estado `AGUARDANDO_CONFERENCIA` alcançável, o motivo do roteamento persistido, o
campo de versão para o lock otimista e — o principal — a mesma mecânica de
`SKIP LOCKED` já implementada e testada na fila de workers.

---

## 10.4 Concorrências que **não** existem neste desenho

Vale dizer o que não precisou de tratamento, para mostrar que a análise foi feita:

- **Duas extrações vigentes ao mesmo tempo:** impossível por índice único parcial
  `unique (documento_id) where vigente` ([07](07-modelo-de-dados.md)). É garantia
  do banco, não da aplicação.
- **Documento processado e reprocessado ao mesmo tempo:** `POST /reprocessar`
  devolve `409 ESTADO_INVALIDO` se já houver tarefa em curso.
- **Duas instâncias da API subindo migração juntas:** o mecanismo de migração usa
  lock de aviso do próprio Postgres. Não é problema nosso, mas é bom saber que já
  está resolvido.
- **Corrida entre expiração de lease e conclusão:** o `UPDATE` de conclusão inclui
  `AND reservada_por = $worker`. Se o lease já expirou e outro worker pegou, a
  conclusão do worker antigo afeta zero linhas e é descartada — sem sobrescrever
  o trabalho do novo.
