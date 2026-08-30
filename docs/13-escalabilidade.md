# 13 — Escalabilidade

Números primeiro, opinião depois.

## 13.1 Premissas de cálculo

| Premissa | Valor | Origem |
|---|---|---|
| Volume médio | 150 documentos/dia | Enunciado |
| Pico | 800 documentos/dia | Enunciado |
| Concentração | "principalmente entre 9h e 11h" → assumo **60% na janela de 2 h** | Interpretação; o enunciado não quantifica |
| Latência por documento | ~25 s (classificação ~5 s + extração ~20 s) | Fato 5–40 s, duas etapas ([ADR-005](adr/ADR-005-duas-etapas.md)) |
| Tamanho médio do arquivo | ~5 MB | Foto de celular (F-08) |
| Documento = arquivo | 1 para 1 | H6 |

Se a concentração for maior que 60% ou a latência ficar no topo da faixa (40 s), o
dimensionamento muda — por isso os números abaixo vêm com a conta à vista, e não
só o resultado.

---

## 13.2 Dia médio: 150 documentos

- Trabalho total: 150 × 25 s = **3.750 s** ≈ 1 h de tempo de worker, diluída no
  dia.
- Um worker, ocioso ~95% do tempo.
- Banco: algumas centenas de escritas por dia. Irrisório.
- Armazenamento: ~750 MB/dia, ~270 GB/ano.

**Conclusão:** tecnicamente trivial. O risco real neste volume é
**superdimensionar** — e é o erro que a arquitetura evita deliberadamente
([05](05-arquitetura.md), F-14).

---

## 13.3 Dia de pico: 800 documentos, 60% em 2 h

- Na janela: 480 documentos em 7.200 s → chegada de **0,067 doc/s**.
- Trabalho gerado na janela: 480 × 25 s = **12.000 s de tempo de worker**.
- Workers para acompanhar em tempo real: 12.000 / 7.200 = **1,67 → 2 workers**.

| Workers | Tempo para drenar a janela | Fila residual às 11h |
|---|---|---|
| 1 | 3 h 20 min | ~320 documentos, drena até ~12h20 |
| 2 | 1 h 40 min | zero |
| **4** | **50 min** | **zero, com 58% de folga** |

**4 workers atendem o pico com margem confortável** (RNF-10) — e "confortável" tem
significado aqui: mesmo que a latência vá para o topo da faixa (40 s em vez de
25 s), 4 workers ainda drenam dentro da janela.

Outras dimensões no pico:

- **Ingestão:** 480 × 5 MB = 2,4 GB em 2 h ≈ 2,7 Mbps sustentados. Nada.
- **Banco:** ~10 escritas/s no auge. Nada.
- **Armazenamento:** 4 GB no dia.

E, o mais importante: **se atrasar, atrasa de forma observável**. `fila.profundidade`
e a idade do item mais antigo ([11](11-observabilidade.md)) tornam o atraso um
número, não uma sensação. O sistema degrada em *espera*, não em *perda* — que é a
propriedade que o assíncrono compra.

---

## 13.4 E se o volume for multiplicado por 10?

**8.000 documentos/dia de pico; 4.800 na janela de 2 h.**

- Chegada: **0,67 doc/s**
- Trabalho na janela: 4.800 × 25 s = **120.000 s**
- Workers para acompanhar: 120.000 / 7.200 = **16,7 → ~20 com folga**

### O que acontece se nada mudar

Nada quebra de forma dramática — e isso é intencional. A fila cresce, o backlog
fica visível, e o sistema drena depois do pico. Com 4 workers, 4.800 documentos
levariam **8 h 20 min** para processar: o documento das 9h05 sai por volta das
17h. Ninguém perde nada; todo mundo espera muito.

Ou seja: **a arquitetura degrada em latência, não em falha.** O primeiro sintoma é
uma métrica, não um incidente.

### Os gargalos, em ordem de aparecimento

#### 1º — Vazão do fornecedor de IA 🔴

Vinte requisições concorrentes sustentadas por 2 h. Este é o primeiro limite real,
e ele **não é nosso**: é o limite de taxa, a quota e a disposição do fornecedor.

Sintoma: `LIMITE_TAXA` (429) subindo em `tentativa_processamento.erro_categoria`,
com fila crescendo apesar de workers ociosos esperando backoff.

O que fazer, em ordem:
1. Negociar quota — solução de contrato, não de código.
2. **Limitador de vazão do lado do cliente**, coordenado entre workers (um bucket
   no Postgres), para não desperdiçar tentativas contra um 429 previsível.
3. **Aqui o circuit breaker passa a valer a pena** — o gatilho declarado em
   [08](08-processamento-ia.md).
4. Fila prioritária: presencial na frente (o cliente está esperando no balcão), o
   resto processa quando der. O campo `prioridade` existe justamente para isso, e
   por isso ele já está no modelo de dados ([07](07-modelo-de-dados.md)).

E o gargalo gêmeo, que dói antes do técnico: **custo**. 8.000 documentos/dia × 2
chamadas = 16.000 chamadas/dia. O que a ×10 realmente força é uma conversa sobre
dinheiro — e é para ela que `custo_estimado_micros` existe desde o primeiro dia.

#### 2º — Workers e a mecânica da fila 🟡

Vinte workers sondando a cada segundo = 20 consultas/s de claim. O Postgres nem
sente, mas há dois ajustes:

- Trocar sondagem por **`LISTEN/NOTIFY`**: o worker acorda quando há trabalho, em
  vez de perguntar. Mudança de **adaptador**, não de arquitetura.
- **Pool de conexões**: 20 workers + N instâncias de API contra o padrão de 100
  conexões do Postgres. Resolve-se com PgBouncer ou pool dimensionado — operação,
  não redesenho.

Se, ainda assim, a fila em banco incomodar, a porta `FilaDeTrabalho` permite
trocar por SQS/Redis. **Mas isso traz de volta o problema do *outbox***
([ADR-002](adr/ADR-002-postgres-como-fila.md)): enfileirar deixa de ser
transacional com a criação do documento, e é preciso uma tabela de saída — que é,
de novo, uma fila no Postgres. O gatilho honesto para essa troca não é volume:
é a necessidade de recursos que a fila caseira não tem (agendamento complexo,
prioridade dinâmica, painel operacional).

#### 3º — Armazenamento e ingestão 🔴

Aqui a mudança é **obrigatória**, não opcional:

- 8.000 × 5 MB = **40 GB/dia**, ~14 TB/ano.
- Na janela: 24 GB em 2 h ≈ 27 Mbps sustentados **passando pela aplicação**.
- Filesystem local impede escalar a API horizontalmente: duas instâncias não
  compartilham disco.

Evolução:
1. **S3/MinIO** — troca do adaptador `ArmazenamentoDeArquivos`. Já previsto
   ([ADR-011](adr/ADR-011-armazenamento-blobs.md)).
2. **Upload direto por URL pré-assinada**: o cliente envia para o storage, a API
   só registra. Tira ~27 Mbps do caminho da aplicação.
   ⚠️ **Custo real dessa mudança:** o hash deixaria de ser calculado no
   recebimento, e a deduplicação antes do custo
   ([09](09-idempotencia-e-duplicidade.md)) precisaria de outro desenho — hash
   calculado pelo cliente e verificado depois, ou verificação assíncrona. É a
   evolução que mais mexe no que já está decidido, e por isso está registrada e
   não subestimada.
3. Ciclo de vida no storage (classe fria após N dias) — que se cruza com a
   política de retenção (RF-E13).

#### 4º — Banco de dados 🟢

- `tentativa_processamento`: 16.000 linhas/dia ≈ 6 M/ano. Confortável com os
  índices parciais previstos.
- `tarefa`: partição por mês ou expurgo de concluídas depois de N dias.
- Leitura escala com réplica, quando os sistemas consumidores apertarem.

O banco é o **último** gargalo — e é o argumento contra tê-lo substituído por
algo "mais escalável" no começo.

---

## 13.5 A trilha de evolução, com gatilhos

Cada passo tem um sinal observável que o dispara. Sem gatilho, "evolução futura"
vira desculpa ou ansiedade.

| Passo | Gatilho observável | Custo |
|---|---|---|
| Mais workers (até ~8) | Idade do item mais antigo > 15 min de forma recorrente | Configuração |
| Teto/limitador de vazão para a IA | `LIMITE_TAXA` aparecendo | Pequeno |
| Fila por prioridade | Reclamação de atendimento presencial | Pequeno (campo já existe) |
| S3 no lugar do filesystem | Precisar de 2ª instância de API, **ou** disco > 60% | Um adaptador |
| `LISTEN/NOTIFY` | > 10 workers | Um adaptador |
| PgBouncer | Conexões > 70% do limite | Operação |
| Circuit breaker | > 2.000 documentos/dia **e** instabilidade recorrente do fornecedor | Pequeno |
| Upload direto ao storage | Rede da aplicação saturando no pico | **Médio — mexe na deduplicação** |
| Réplica de leitura | Consultas de sistemas internos afetando o worker | Operação |
| Particionamento de `tentativa` | > 10 M linhas | Migração |
| Fila externa (SQS/Redis) | Necessidade de recursos que a fila caseira não tem | Médio + outbox |

**O que não está na lista, de propósito:** microsserviços, Kafka, Kubernetes,
CQRS. Nenhum deles resolve algum dos gargalos acima. O primeiro gargalo é a quota
de um fornecedor externo, e nenhuma arquitetura interna conserta isso.

---

## 13.6 A conclusão que interessa

**No volume declarado, o sistema é pequeno.** A arquitetura foi dimensionada para
ele — 4 workers, um banco, disco local — e não para um futuro imaginado.

**No cenário ×10, o primeiro gargalo é externo** (vazão e custo do fornecedor), e
os dois gargalos internos (armazenamento e mecânica da fila) são resolvidos
trocando **adaptadores**, sem tocar em domínio, aplicação nem API.

Essa é a propriedade que se estava comprando com as portas do
[capítulo 5](05-arquitetura.md): não flexibilidade abstrata, mas um caminho
conhecido e barato para os três ou quatro pontos onde a pressão de fato vai
aparecer.
