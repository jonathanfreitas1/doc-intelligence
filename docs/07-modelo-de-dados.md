# 07 — Modelo de dados

Sete tabelas. A tentação aqui é fazer três (documento, resultado, log) — e é
exatamente o que produz um sistema que ninguém consegue auditar depois. Cada
tabela extra abaixo existe para responder a uma pergunta que alguém **vai** fazer.

```
    recebimento ─┐
                 ├──► documento ──┬──► tarefa
    (N envios)   │   (1 por hash) │
                 │                ├──► tentativa_processamento (N chamadas ao fornecedor)
                 │                │
                 │                ├──► extracao (N versões, 1 vigente)
                 │                │
                 │                └──► item_conferencia (0 ou 1 aberto)
                 │
                 └── evento_auditoria (append-only, referencia qualquer entidade)
```

---

## 7.1 `documento`

**Finalidade.** A identidade do documento no sistema. **Um por conteúdo único** —
não um por envio. Essa distinção é a base da estratégia de duplicidade.

| Campo | Tipo | Observação |
|---|---|---|
| `id` | ULID (texto) | Ordenável no tempo, o que dá localidade de índice e paginação natural — um UUIDv4 espalharia as inserções pelo índice. Não expõe contagem como um serial. |
| `hash_conteudo` | char(64) | SHA-256 do binário. **Único.** É o eixo de toda a deduplicação. |
| `nome_original` | texto | Só proveniência. Nunca influencia decisão, nunca vai para log (F-10). |
| `mime_type` | texto | Detectado por magic bytes, não pelo header declarado. |
| `tamanho_bytes` | bigint | |
| `chave_armazenamento` | texto | Gerada (UUID + extensão). Nunca deriva do nome do usuário (RNF-16). |
| `estado` | enum | `RECEBIDO`, `EM_PROCESSAMENTO`, `PROCESSADO`, `AGUARDANDO_CONFERENCIA`, `CONFERIDO`, `FALHA_PERMANENTE` |
| `tipo_detectado` | enum, nulo | Nulo até classificar. Inclui `DESCONHECIDO`. |
| `confianca_classificacao` | numeric(4,3), nulo | |
| `confianca_minima_campos` | numeric(4,3), nulo | Denormalizado de propósito: é o que a listagem ordena e filtra, e recalcular a partir do JSONB a cada consulta seria caro. |
| `nome_proposto` | texto, nulo | Resultado da função determinística ([ADR-009](adr/ADR-009-nome-deterministico.md)). |
| `destino_roteamento` | enum, nulo | `AUTOMATICO` \| `CONFERENCIA` |
| `motivo_roteamento` | enum, nulo | **Por que** foi para conferência. Sem isso não dá para medir se o limiar está bom. |
| `prioridade` | smallint, default 0 | Reservado. Viabiliza fila por prioridade (RF-E) sem migração. |
| `versao` | int, default 1 | Lock otimista (RNF-47). |
| `criado_em` / `atualizado_em` | timestamptz | |

**Índices**

| Índice | Para quê |
|---|---|
| `unique (hash_conteudo)` | **O mecanismo de deduplicação.** Não é otimização — é a regra de negócio. |
| `(criado_em desc, id desc)` | Paginação por keyset ([06](06-api.md)). |
| `(estado, criado_em desc)` | Filtro por estado, o mais comum. |
| `(destino_roteamento, criado_em desc) where destino_roteamento = 'CONFERENCIA'` | Índice parcial: a fila de conferência é uma fração pequena do total; indexar o todo desperdiça. |
| `(tipo_detectado, criado_em desc)` | Filtro por tipo. |

**Restrições**

- `hash_conteudo` único (o coração).
- `tamanho_bytes > 0`.
- `CHECK`: se `estado` ∈ (`PROCESSADO`, `AGUARDANDO_CONFERENCIA`) então
  `tipo_detectado` e `destino_roteamento` não são nulos. Estados que mentem sobre
  o próprio conteúdo são a fonte clássica de bug de leitura.
- Transições de estado são validadas **no domínio** (máquina de estados), não por
  trigger. Regra no banco é invisível para quem lê o código.

**Auditoria.** `criado_em`, `atualizado_em`, `versao`, e toda mudança relevante
espelhada em `evento_auditoria`.

---

## 7.2 `recebimento`

**Finalidade.** Cada vez que alguém enviou o arquivo. É a tabela que responde
"esse documento foi mandado três vezes, por dois canais diferentes" — informação
que se perde completamente se a duplicata for apenas descartada.

| Campo | Tipo | Observação |
|---|---|---|
| `id` | ULID | |
| `documento_id` | FK → `documento` | Vários recebimentos, um documento. |
| `canal` | enum | `whatsapp`, `email`, `presencial`, `api` |
| `referencia_externa` | texto, nulo | Id no sistema de origem. |
| `chave_idempotencia` | texto, nulo | Do header `Idempotency-Key`. |
| `nome_arquivo_enviado` | texto | Pode diferir entre envios do mesmo conteúdo — e é evidência útil. |
| `foi_duplicata` | boolean | Se este envio específico caiu na deduplicação. |
| `recebido_por` | texto | Consumidor/chave de API. |
| `recebido_em` | timestamptz | |

**Índices:** `(documento_id, recebido_em)`; `unique (chave_idempotencia) where
chave_idempotencia is not null` — índice único **parcial**, porque a chave é
opcional e vários nulos não podem colidir.

**Por que não é só um contador em `documento`.** Um contador diz "3". Esta tabela
diz "veio pelo WhatsApp às 9h02, de novo pelo WhatsApp às 9h04, e o atendimento
mandou por e-mail às 11h" — que é o que permite entender **por que** há
duplicatas e agir na origem. Custo: uma tabela e um insert. Barato.

---

## 7.3 `tarefa`

**Finalidade.** A fila. Estado da **execução**, separado do estado do **negócio**.

| Campo | Tipo | Observação |
|---|---|---|
| `id` | ULID | |
| `documento_id` | FK | |
| `tipo` | enum | `PROCESSAR_DOCUMENTO` (único no MVP; o campo evita retrabalho no segundo tipo) |
| `estado` | enum | `PENDENTE`, `EM_EXECUCAO`, `CONCLUIDA`, `FALHA` |
| `tentativas` | int, default 0 | Quantas vezes esta tarefa já foi executada. |
| `visivel_em` | timestamptz | O backoff. Enquanto `visivel_em > now()`, ninguém reivindica. |
| `reservada_por` | texto, nulo | Identificador do worker. |
| `reservada_ate` | timestamptz, nulo | **O lease.** Expirou, volta para a fila (RNF-51). |
| `prioridade` | smallint, default 0 | |
| `correlation_id` | texto | Atravessa a fronteira assíncrona (RNF-30). Sem isto, o log da API e o log do worker são dois universos. |
| `ultimo_erro_categoria` | enum, nulo | |
| `criada_em` / `atualizada_em` | timestamptz | |

**Índice de claim** — o único índice de desempenho que realmente importa aqui:

```
(estado, visivel_em, prioridade desc, criada_em)  where estado = 'PENDENTE'
```

Parcial, porque tarefas concluídas dominam a tabela em poucos dias e não devem
pesar no índice que o worker usa a cada segundo.

**Por que `tarefa` e `documento.estado` são coisas separadas.** Fundir os dois é
a simplificação óbvia e errada. `tentativas`, `visivel_em`, `reservada_ate` e
`reservada_por` são detalhes de **execução**; colocá-los em `documento` polui a
entidade de negócio com mecânica de fila e impede que um mesmo documento tenha um
reprocessamento em curso enquanto guarda seu estado anterior. O custo é uma
tabela; o benefício é que a entidade de domínio continua sendo sobre o documento.

---

## 7.4 `tentativa_processamento`

**Finalidade.** Uma linha por **chamada ao fornecedor**. É simultaneamente:
rastreabilidade, contabilidade de custo, métrica de latência e diagnóstico de
falha. Se eu pudesse manter só uma tabela além de `documento`, seria esta.

| Campo | Tipo | Observação |
|---|---|---|
| `id` | ULID | |
| `documento_id` | FK | |
| `tarefa_id` | FK, nulo | |
| `numero` | int | Sequencial por documento. |
| `etapa` | enum | `CLASSIFICACAO` \| `EXTRACAO` — [ADR-005](adr/ADR-005-duas-etapas.md) |
| `estado` | enum | `EM_ANDAMENTO`, `SUCESSO`, `ERRO` |
| `fornecedor` | texto | `mock`, `anthropic`, … |
| `modelo_solicitado` | texto | O que pedimos. |
| `modelo_reportado` | texto, nulo | O que o fornecedor disse ter usado. **Nem sempre é o mesmo** (RNF-65). |
| `prompt_id` | texto, nulo | `comprovante-residencia@v2` |
| `prompt_hash` | char(64), nulo | Pega a edição sem bump de versão (RNF-69). |
| `schema_versao` | int, nulo | |
| `iniciada_em` / `concluida_em` | timestamptz | |
| `duracao_ms` | int, nulo | |
| `tokens_entrada` / `tokens_saida` | int, nulo | |
| `custo_estimado_micros` | bigint, nulo | Inteiro em micro-unidades da moeda. **Nunca `float` para dinheiro.** |
| `erro_categoria` | enum, nulo | `TIMEOUT`, `LIMITE_TAXA`, `INDISPONIVEL`, `ERRO_FORNECEDOR`, `SCHEMA_INVALIDO`, `REQUISICAO_INVALIDA`, `RECUSA_DE_CONTEUDO` |
| `erro_detalhe` | texto, nulo | Mensagem do fornecedor, **sem conteúdo do documento**. |
| `correlation_id` | texto | |

**Índices:** `(documento_id, numero)`; `(estado, iniciada_em)` para achar
tentativas presas; `(iniciada_em desc)` para relatório de custo diário;
`(prompt_id)` para reprocessamento seletivo por versão de prompt (RNF-39, RNF-72).

**A linha nasce antes da chamada e é fechada depois** ([05](05-arquitetura.md)).
Uma tentativa `EM_ANDAMENTO` velha é evidência de processo morto no meio — e
possivelmente de dinheiro gasto sem resultado. Gravar só no sucesso apagaria
justamente os casos que importam.

---

## 7.5 `extracao`

**Finalidade.** O resultado estruturado. **Imutável e versionada**
([ADR-008](adr/ADR-008-extracoes-imutaveis.md)).

| Campo | Tipo | Observação |
|---|---|---|
| `id` | ULID | |
| `documento_id` | FK | |
| `tentativa_id` | FK, nulo | Nulo quando a origem é humana. |
| `versao` | int | 1, 2, 3… por documento. |
| `vigente` | boolean | Exatamente uma por documento. |
| `origem` | enum | `IA` \| `HUMANA` |
| `tipo_documento` | enum | |
| `campos` | jsonb | `{ "cpf": "…", "titular": "…" }` |
| `confianca_por_campo` | jsonb | `{ "cpf": 0.98, … }`. Nulo quando `origem = HUMANA` — pessoa não tem confiança probabilística, e fingir que tem seria mentira no dado. |
| `schema_versao` | int | |
| `criada_por` | texto, nulo | Usuário, quando humana. |
| `criada_em` | timestamptz | |

**Índices**

- `unique (documento_id) where vigente` — **índice único parcial**. Garante *no
  banco* que só existe uma extração vigente. Sem isso, um bug de concorrência
  produz dois "vigentes" e a leitura passa a depender de sorte.
- `unique (documento_id, versao)`
- `(tipo_documento, criada_em desc)`
- GIN em `campos` — só quando houver consulta por campo. **No MVP, não criar**:
  índice GIN sem consulta que o use é custo de escrita puro.

**Por que JSONB e não uma tabela de campos.** Os campos variam por tipo (H2) e vão
mudar junto com os prompts, que mudarão "diversas vezes no primeiro ano" (F-06).
Uma tabela por tipo significaria migração de schema a cada ajuste de prompt —
acoplar DDL a redação de texto. Uma tabela `campo (documento_id, nome, valor)`
(EAV) perde tipagem, valida nada e consulta mal. O JSONB é validado na borda pelo
schema Zod do tipo, que **é** o contrato — a validação existe, só não mora no
DDL.

**Trade-off assumido:** o banco não impede um JSONB malformado se alguém escrever
direto por SQL. Aceito: a única porta de escrita é a aplicação.

---

## 7.6 `item_conferencia`

**Finalidade.** A fila de trabalho humano. Tabela criada no MVP (é para onde
`AGUARDANDO_CONFERENCIA` aponta), **endpoints não implementados** ([10](10-concorrencia.md)).

| Campo | Tipo | Observação |
|---|---|---|
| `id` | ULID | |
| `documento_id` | FK, único quando aberto | |
| `motivo` | enum | Igual a `documento.motivo_roteamento` |
| `estado` | enum | `PENDENTE`, `RESERVADO`, `CONCLUIDO`, `DESCARTADO` |
| `reservado_por` / `reservado_ate` | texto / timestamptz, nulos | Lease de 15 min |
| `concluido_por` / `concluido_em` | texto / timestamptz, nulos | |
| `tempo_conferencia_ms` | int, nulo | **A métrica do produto** ([Q2](00-hipoteses-e-perguntas.md)). Se não for gravada desde o começo, nunca se saberá se 4 min viraram 40 s ou 3 min. |
| `criado_em` | timestamptz | |

**Índices:** `(estado, reservado_ate, criado_em)` para o claim;
`unique (documento_id) where estado in ('PENDENTE','RESERVADO')` — impede dois
itens abertos para o mesmo documento.

---

## 7.7 `evento_auditoria`

**Finalidade.** Trilha append-only. **Não é log de aplicação.** Log é operacional,
efêmero e pode ser descartado; isto é dado de negócio e permanente.

| Campo | Tipo |
|---|---|
| `id` | ULID |
| `entidade` / `entidade_id` | texto |
| `acao` | texto — `DOCUMENTO_RECEBIDO`, `DUPLICATA_DETECTADA`, `PROCESSAMENTO_CONCLUIDO`, `EXTRACAO_CORRIGIDA`, `REPROCESSAMENTO_SOLICITADO`, … |
| `ator` / `ator_tipo` | texto / enum (`SISTEMA`, `USUARIO`, `API_KEY`) |
| `dados_antes` / `dados_depois` | jsonb, nulos |
| `motivo` | texto, nulo |
| `correlation_id` | texto |
| `ocorrido_em` | timestamptz |

**Índices:** `(entidade, entidade_id, ocorrido_em desc)`; `(ocorrido_em desc)`.

**Restrição:** sem `UPDATE` e sem `DELETE`. Em produção, garantido por permissão
de banco (o papel da aplicação só tem `INSERT` e `SELECT` nesta tabela) — não por
convenção.

⚠️ **Cuidado de privacidade:** `dados_antes`/`dados_depois` de uma correção humana
contêm valores de campo — ou seja, **dado pessoal**. Isso é intencional (é a
finalidade da auditoria), mas significa que esta tabela entra no escopo de
criptografia e retenção em produção (RNF-21, RNF-28), e que ela nunca deve ser
exportada para ferramenta de log.

---

## 7.8 Como o modelo trata cada preocupação

### Documentos duplicados
Índice único em `documento.hash_conteudo`. Envio repetido não cria documento —
cria `recebimento` com `foi_duplicata = true`. Nenhuma tarefa é enfileirada,
nenhum custo é gerado. [09](09-idempotencia-e-duplicidade.md).

### Tentativas de processamento
`tarefa.tentativas` é o contador que governa o retry; `tentativa_processamento` é
o registro histórico de cada chamada. **São duas coisas:** a primeira é mecânica
de fila (efêmera, some quando a tarefa conclui), a segunda é evidência
(permanente). Confundi-las custa a auditoria.

### Erros
Categorizados em `tentativa_processamento.erro_categoria` (enum, não texto livre —
enum é consultável e decidível), com o detalhe em `erro_detalhe`. O erro que
encerra o assunto também vira `documento.estado = FALHA_PERMANENTE` e um evento de
auditoria.

### Versões do modelo
`modelo_solicitado` **e** `modelo_reportado` por tentativa. Extrações antigas
nunca são invalidadas por uma troca de modelo: continuam válidas, marcadas com o
modelo que as produziu (RNF-66). Comparar dois modelos sobre o mesmo documento é
apenas duas extrações, uma vigente (RNF-67).

### Versões dos prompts
`prompt_id` (`{tipo}@v{n}`) **e** `prompt_hash` por tentativa. O id diz o que
achamos que rodou; o hash diz o que rodou de fato. `schema_versao` é separada
porque mudar a redação do prompt e mudar o formato de saída são eventos
diferentes, com consequências diferentes (RNF-71).

### Resultados extraídos
`extracao`, append-only, uma vigente garantida por índice único parcial. O que a
IA disse e o que a pessoa corrigiu coexistem para sempre — que é o que permite,
mais adiante, medir a taxa de erro real do modelo comparando `origem = IA` com
`origem = HUMANA` sobre o mesmo documento. **Esse dado é a única forma honesta de
responder a [Q1](00-hipoteses-e-perguntas.md)**, e ele só existe porque a extração
não é sobrescrita.

---

## 7.9 O que deliberadamente **não** está no modelo

| Não existe | Por quê |
|---|---|
| Tabela `tipo_documento` / `campo_do_tipo` | Tipos, campos e limiares são **código** no MVP (enum + schema Zod + política), versionados com o repositório e testáveis. Viram tabela quando alguém que não é desenvolvedor precisar editá-los — e aí a decisão é consciente ([ADR-006](adr/ADR-006-prompts-versionados.md)). |
| Tabela `usuario` | O MVP autentica por chave de API (H11, [ADR-012](adr/ADR-012-autenticacao.md)). Modelar usuários agora seria inventar um requisito. |
| Tabela `cliente` / `processo` | O enunciado não pede vincular documento a cliente ou processo. É provavelmente o próximo requisito real — mas inventá-lo agora significa modelar errado sem ninguém para corrigir. |
| `escritorio_id` em tudo | H4. Se essa hipótese cair, é migração de índices únicos — cara, mas viável. **Vale confirmar antes de codar.** |
| Soft delete | Ninguém pediu exclusão. Quando o requisito de expurgo aparecer (RF-E13), ele será exclusão de verdade, com registro de auditoria — não uma flag que finge. |
| Tabela de log | Log é `stdout` estruturado, coletado pela infraestrutura. Log em banco cresce sem limite e disputa I/O com o trabalho real. |
