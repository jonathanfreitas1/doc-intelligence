# 05 — Arquitetura

## 5.1 Princípio que organiza tudo

Há **uma** fronteira que justifica a arquitetura inteira:

> Do lado de cá, tudo é rápido, barato, determinístico e confiável.
> Do lado de lá, tudo é lento, caro, probabilístico e falível.

Do lado de cá: receber, validar, hashear, persistir, consultar.
Do lado de lá: o fornecedor de IA.

Todas as decisões seguintes são consequência de manter esses dois mundos
separados: o assíncrono existe porque o lado de lá é lento; a porta existe porque
o lado de lá é substituível; a tabela de tentativas existe porque o lado de lá é
falível e caro; o versionamento existe porque o lado de lá muda sozinho.

Um segundo princípio, negativo, é igualmente importante: **abstrações só onde a
variabilidade é comprovada**. Há quatro pontos de variabilidade demonstrados pelo
enunciado — fornecedor de IA, armazenamento de arquivos, fila e persistência.
Esses quatro ganham porta. O resto é código direto. Criar interface para tudo
"por hexagonal" seria overengineering, e o enunciado pede explicitamente para
evitar.

---

## 5.2 Visão de componentes

```
┌───────────────────────────────────────────────────────────────────────┐
│ PROCESSO 1 · API HTTP                                                 │
│                                                                       │
│  interfaces/http                                                      │
│    rotas · validação de entrada · autenticação · mapeamento de erro   │
│    ▼                                                                  │
│  application  (casos de uso)                                          │
│    ReceberDocumento · ConsultarDocumento · ListarDocumentos           │
│    ReprocessarDocumento                                               │
│    ▼                                                                  │
│  domain  (puro, sem I/O)                                              │
│    Documento · Extracao · TipoDocumento · schemas de campos           │
│    PoliticaDeConfianca · GeradorDeNome · MaquinaDeEstados             │
│    ▲                                                                  │
│  ports  (interfaces)                                                  │
│    DocumentoRepositorio · ArmazenamentoDeArquivos                     │
│    FilaDeTrabalho · ExtratorDeDocumento · Relogio · Registrador       │
└──────────────────┬────────────────────────────────────────────────────┘
                   │  mesmas portas, mesmo domínio
┌──────────────────┴────────────────────────────────────────────────────┐
│ PROCESSO 2 · WORKER                                                   │
│                                                                       │
│  worker/laco       claim → executar → concluir/reagendar              │
│    ▼                                                                  │
│  application                                                          │
│    ProcessarDocumento  (orquestra classificação, extração,            │
│                         tentativas, política, nome, estado)           │
└───────────────────────────────────────────────────────────────────────┘

              ambos os processos usam os mesmos adaptadores:

┌───────────────────────────────────────────────────────────────────────┐
│ infrastructure/adapters                                               │
│   PostgresDocumentoRepositorio    ArmazenamentoEmDisco                │
│   PostgresFilaDeTrabalho          ExtratorMock  ← MVP                 │
│   RegistradorPino                 ExtratorAnthropic  ← futuro         │
└───────────────────────────────────────────────────────────────────────┘

┌──────────────┐   ┌──────────────┐   ┌────────────────────┐
│ PostgreSQL   │   │ Disco/Volume │   │ Fornecedor de IA   │
│ dados + fila │   │ blobs        │   │ (externo, mockado) │
└──────────────┘   └──────────────┘   └────────────────────┘
```

**Dois processos, um código-base.** Não são dois serviços: são dois pontos de
entrada do mesmo artefato (`npm run start:api`, `npm run start:worker`). Isso dá
o benefício operacional de escalar workers independentemente da API, sem o custo
de manter dois repositórios, dois deploys e um contrato entre eles.

Separar em dois serviços de verdade seria a decisão errada aqui: eles compartilham
domínio e modelo de dados inteiros, e o único motivo para separá-los seria escalar
— o que já é possível com dois processos do mesmo artefato.

---

## 5.3 Responsabilidades e fronteiras

| Camada | Responsabilidade | Pode importar de | **Não pode** |
|---|---|---|---|
| `domain` | Regras que continuam verdadeiras sem banco, sem HTTP e sem IA: o que é cada tipo de documento, quais campos ele tem, quando a confiança é suficiente, como se monta o nome, quais transições de estado são válidas. | nada (só a linguagem) | **qualquer** I/O, ORM, framework HTTP, SDK, `Date.now()` |
| `ports` | Contratos com o mundo externo, escritos na linguagem do domínio. | `domain` | implementações |
| `application` | Casos de uso: orquestram portas, cuidam de transação e sequência. Sem regra de negócio própria — ela mora no domínio. | `domain`, `ports` | adaptadores concretos, HTTP, SQL |
| `infrastructure` | Implementações das portas. Traduz do mundo real para o domínio (camada anticorrupção). | tudo | conter regra de negócio |
| `interfaces/http` | Traduzir HTTP ↔ caso de uso. Validar entrada, autenticar, mapear erro para status. | `application`, `domain` | falar com banco ou fornecedor diretamente |

**A fronteira é verificada, não confiada.** Regra de lint de dependência
(`eslint-plugin-boundaries` ou equivalente) reprova no CI se `domain` importar de
`infrastructure` (RNF-61). Fronteira que depende de disciplina humana não é
fronteira — é intenção.

### Por que o domínio não conhece o relógio

`Relogio` é porta. Parece exagero, mas política de confiança e geração de nome
usam data, e testes de negócio que dependem de `new Date()` são intermitentes.
É uma interface de um método que elimina uma classe inteira de teste instável.

---

## 5.4 Fluxo dos dados

### Recebimento (síncrono, milissegundos)

```
1. HTTP multipart chega
2. Autenticação (chave de API)
3. Streaming do corpo, simultaneamente:
     · acumula SHA-256
     · conta bytes (aborta ao passar de 25 MB, sem ler o resto)
     · inspeciona os primeiros bytes (magic bytes)
     · escreve em arquivo temporário
4. Validação: tipo permitido? tamanho? não vazio?
5. Move o temporário para a chave definitiva (UUID) no armazenamento
6. TRANSAÇÃO ÚNICA:
     INSERT documento (hash único)  ──► violação de unicidade?
                                          └► sim: é duplicata.
                                             INSERT recebimento apontando
                                             para o documento existente.
                                             COMMIT. Responde 200.
     INSERT recebimento
     INSERT tarefa (estado PENDENTE, visivel_em = agora)
     COMMIT
7. Responde 202 com id, estado e Location
```

Duas coisas merecem destaque:

**O hash é calculado durante o upload, não depois.** Ler o arquivo duas vezes (uma
para gravar, outra para hashear) dobra I/O sem motivo.

**A duplicata é descoberta pela violação do índice único, não por um `SELECT`
antes.** `SELECT` seguido de `INSERT` tem janela de corrida: dois uploads
simultâneos do mesmo arquivo passam ambos pelo `SELECT` e ambos inserem. O banco
é o único árbitro confiável de unicidade (RNF-42).

⚠️ **Ordem deliberada:** o blob é gravado **antes** do commit. Se o commit falhar,
sobra um blob órfão — desperdício de disco, limpável por varredura periódica. A
ordem inversa (commit primeiro) deixaria uma linha de banco apontando para um
arquivo que não existe, o que é um erro em tempo de leitura. **Órfão silencioso de
disco é melhor que referência quebrada de banco.**

### Processamento (assíncrono, dezenas de segundos)

```
1. Worker reivindica uma tarefa (SKIP LOCKED + lease)
2. Verifica a guarda de idempotência (RF-M12):
     já existe extração de sucesso para (documento, prompt@v, modelo@v)?
       └► sim: conclui a tarefa sem gastar nada
3. Documento → EM_PROCESSAMENTO
4. Etapa de classificação:
     abre tentativa → chama a porta com timeout → fecha a tentativa
     (grava duração, modelo, prompt, tokens, custo, resultado ou categoria de erro)
5. Etapa de extração, com o prompt do tipo classificado: idem
6. Valida a resposta contra o schema do tipo
7. Persiste a extração (nova linha; marca como vigente)
8. Aplica a PoliticaDeConfianca → PROCESSADO | AGUARDANDO_CONFERENCIA (+ motivo)
9. Gera o nome proposto (função pura)
10. Conclui a tarefa

Em qualquer erro:
   categoriza → retentável?
     sim  → tentativas < 3 ? reagenda com backoff+jitter : FALHA_PERMANENTE
     não  → FALHA_PERMANENTE (ou AGUARDANDO_CONFERENCIA, se for RECUSA_DE_CONTEUDO)
```

**Por que a tentativa é aberta antes da chamada e fechada depois:** se o processo
morre no meio, existe uma tentativa em aberto — evidência de que a chamada
aconteceu e possivelmente foi cobrada. Gravar a tentativa só no sucesso apagaria
exatamente os casos que precisamos investigar.

---

## 5.5 Comunicação entre componentes

| Entre | Como | Por quê |
|---|---|---|
| Cliente ↔ API | HTTP/JSON, multipart no upload | Consumidor são "outros sistemas internos"; HTTP é o denominador comum. |
| API → Worker | Tabela de fila no PostgreSQL | Permite enfileirar **dentro da mesma transação** que cria o documento. Com fila externa seria preciso um *outbox* — e o outbox é justamente uma tabela no banco. ([ADR-002](adr/ADR-002-postgres-como-fila.md)) |
| Worker → IA | Chamada síncrona via porta, com timeout e `AbortSignal` | Simples e suficiente: o worker é o único que espera, e ele pode esperar. |
| Cliente ← resultado | Polling em `GET /documentos/{id}` | Webhook exige entrega garantida, retry, assinatura e endpoint do consumidor. Polling custa ~5% disso e resolve para volume interno. Webhook é RF-E9. |

Não há comunicação worker → API. Se houvesse, seria acoplamento desnecessário
entre processos que já compartilham o banco.

---

## 5.6 Persistência

**PostgreSQL** para dados, fila e locks. **Sistema de arquivos** (volume) para
blobs no MVP, atrás da porta `ArmazenamentoDeArquivos`.

Por que Postgres e não SQLite: precisamos de `FOR UPDATE SKIP LOCKED` (não
existe no SQLite), de escrita concorrente real por vários workers (o SQLite
serializa escritas) e de `JSONB` com índice. Detalhes e alternativas em
[ADR-002](adr/ADR-002-postgres-como-fila.md).

Por que arquivo local e não S3/MinIO no MVP: um contêiner a menos para o avaliador
subir, e a porta torna a troca uma mudança de um arquivo. A limitação (não escala
horizontalmente, não sobrevive ao contêiner) está registrada em
[ADR-011](adr/ADR-011-armazenamento-blobs.md) — e no cenário ×10 ela é o **terceiro
gargalo** ([13](13-escalabilidade.md)).

O que fica em JSONB e o que fica em coluna: campos extraídos e confianças vão em
`JSONB`, porque o formato varia por tipo e evolui com os prompts — modelar sete
tabelas de campos que mudam a cada mudança de prompt seria acoplar o schema do
banco à redação de um texto. Tudo que é consultado ou filtrado (estado, tipo,
datas, hash, versões, custo) é coluna real, com índice. Detalhes em
[07](07-modelo-de-dados.md).

---

## 5.7 Integração com o provedor de IA

Uma porta:

```
ExtratorDeDocumento
  classificar(arquivo, contexto) → { tipo, confianca, metadados }
  extrair(arquivo, tipo, contexto) → { campos, confiancaPorCampo, metadados }
```

`metadados` sempre traz fornecedor, modelo reportado, identificador e hash do
prompt, versão do schema, duração, tokens e custo estimado — porque
rastreabilidade não pode ser opcional para o adaptador.

Nada do SDK do fornecedor atravessa essa fronteira. O adaptador é camada
anticorrupção: erro do fornecedor vira categoria do domínio, resposta do
fornecedor vira DTO validado, e uma resposta que não passa no schema é **falha da
tentativa**, não um resultado ruim.

Duas implementações: `ExtratorMock` (MVP) e `ExtratorAnthropic` (futuro). O mock
não é trivial — ele sabe demorar, estourar timeout, devolver cada categoria de
erro, devolver baixa confiança e devolver JSON malformado, tudo controlado por
configuração, e é **determinístico por hash de entrada** (mesmo arquivo, mesma
resposta) para que os testes não sejam intermitentes.

Detalhes completos em [08](08-processamento-ia.md) e
[ADR-004](adr/ADR-004-porta-extrator.md).

---

## 5.8 Processamento síncrono ou assíncrono

**Assíncrono**, sem alternativa razoável — ver F-01 em
[04](04-riscos-e-fatos-do-ambiente.md) e
[ADR-001](adr/ADR-001-processamento-assincrono.md).

O custo assumido: o cliente precisa fazer polling, o sistema tem estados
intermediários, e existe um novo modo de falha (tarefa presa) — resolvido por
lease. É um custo real, pago conscientemente, contra a alternativa de um sistema
que quebra no primeiro pico.

---

## 5.9 Tratamento de erros

Três níveis, com regras diferentes:

**1. Erro de entrada (HTTP, síncrono).** Validação na borda, resposta `4xx`
imediata com código de negócio estável, nada persistido. O cliente sabe o que
fazer.

**2. Erro de processamento (worker, assíncrono).** Não há cliente para avisar. O
erro vira **estado do documento** + registro de tentativa com categoria. Retry só
para transitório, limitado. Depois de esgotado, `FALHA_PERMANENTE` — visível na
listagem e reprocessável, nunca perdido em silêncio.

**3. Erro inesperado.** Capturado na borda, respondido como `500` com
`correlation_id` (RNF-53), logado com pilha completa **e sem dado pessoal**.
Nunca vaza mensagem de banco nem stack trace para o cliente.

Formato único de erro em toda a API ([06](06-api.md)), com códigos estáveis —
consumidores internos programam contra o código, não contra a mensagem, que pode
mudar.

---

## 5.10 Estratégia para processamento demorado

1. **Fronteira assíncrona** — a requisição não espera.
2. **Timeout duro** de 45 s por chamada, com abort real da conexão.
3. **Lease** na tarefa: o worker reivindica por N minutos; se morrer, expira e
   volta para a fila sozinha.
4. **Guarda de idempotência** antes da chamada paga, para que a reentrega por
   lease expirado não vire cobrança dupla.
5. **Backoff exponencial com jitter** — o jitter importa: sem ele, N workers que
   falharam juntos voltam juntos e martelam o fornecedor em uníssono.
6. **Visibilidade da fila**: profundidade e idade do item mais antigo são
   consultáveis por SQL. "Está lento" precisa virar um número.

---

## 5.11 Estratégia para duplicidade

Resumo: hash SHA-256 no recebimento, índice único no banco, duplicata detectada
**antes** de qualquer custo, resposta `200` com o documento existente (não `409`,
porque reenviar é um caso esperado, não um erro). Detalhamento, alternativas
consideradas e limitações honestas em [09](09-idempotencia-e-duplicidade.md).

---

## 5.12 Estratégia para concorrência

Três concorrências distintas, três mecanismos:

| Concorrência | Mecanismo |
|---|---|
| Vários workers na mesma fila | `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)` + lease |
| Uploads simultâneos do mesmo arquivo | Índice único no hash; a violação é tratada como caminho normal |
| Duas pessoas na fila de conferência | Reserva atômica (mesmo `SKIP LOCKED`) + lock otimista por versão no salvamento |

Detalhamento e alternativas descartadas em [10](10-concorrencia.md).

---

## 5.13 Stack — e a justificativa de cada escolha

O enunciado pede para não escolher tecnologia por preferência. Então o critério
declarado, em ordem: (a) atende o requisito; (b) minimiza partes móveis; (c)
permite que um avaliador rode em 5 minutos; (d) velocidade de entrega da equipe
que vai construir.

| Escolha | Alternativas consideradas | Por que esta |
|---|---|---|
| **TypeScript / Node 22** | Python + FastAPI; Go | Todas atendem. Python tem vantagem em ecossistema de documentos (OCR, PDF), que **não usamos** no MVP. Go tem vantagem em concorrência, que aqui é I/O-bound e irrelevante. Desempate por (d): a equipe entrega mais rápido e com menos erro na stack que domina, e o tempo economizado foi para a especificação — que é o que está sendo avaliado. Declarado como desempate legítimo, não como preferência estética. |
| **Fastify** | Express; NestJS | Express é minimalista demais (validação, esquema e tipagem viram artesanato). NestJS traz DI e módulos, mas impõe estrutura própria que competiria com a arquitetura em camadas — e adiciona conceitos que um avaliador precisa aprender para ler o código. Fastify fica no meio: validação por esquema nativa, hooks para autenticação e correlação, streaming de multipart com limite de tamanho **antes** de consumir o corpo (RNF-19). |
| **PostgreSQL 16** | SQLite; MySQL; Mongo | `SKIP LOCKED`, `JSONB`, índice parcial e único, escrita concorrente. SQLite não faz fila com múltiplos escritores. Mongo não dá a transação que o passo 6 do recebimento precisa. |
| **Fila no próprio Postgres** | BullMQ+Redis; SQS; RabbitMQ | [ADR-002](adr/ADR-002-postgres-como-fila.md). Resumo: no volume deste sistema, uma fila externa adiciona um serviço, um modo de falha e a necessidade de *outbox* — em troca de recursos (prioridade, agendamento, painel) que não precisamos ainda. |
| **Prisma** | Drizzle; Kysely; SQL puro | Migrações maduras e tipagem forte. **Custo assumido:** Prisma não expressa `FOR UPDATE SKIP LOCKED`, então o *claim* da fila é SQL cru via `$queryRaw`. Isso é aceitável e está isolado em um adaptador — mas é honesto dizer que é uma verruga. Drizzle seria melhor nesse ponto específico e pior em ferramenta de migração. |
| **Zod** | JSON Schema + Ajv; class-validator | Uma definição serve para três coisas: validar a entrada HTTP, validar a resposta do fornecedor e derivar o tipo TypeScript. Menos lugares onde a verdade pode divergir. |
| **Pino** | Winston; console | JSON estruturado, rápido, com redação de campos — que é requisito de privacidade (RNF-24), não conforto. |
| **Vitest + Testcontainers** | Jest; banco compartilhado de teste | Testes de integração contra Postgres real, isolados por execução. Banco de teste compartilhado gera intermitência que corrói a confiança na suíte. |
| **Docker Compose** | instruções de instalação manual | RNF-62. |

### Idioma no código

Domínio em português (`Documento`, `Extracao`, `PoliticaDeConfianca`,
`AGUARDANDO_CONFERENCIA`), infraestrutura em inglês (`repository`, `adapter`,
`port`). Motivo: os termos do domínio são os termos que o escritório usa, e
traduzi-los cria um dicionário mental permanente entre a conversa e o código.
Termos técnicos são convenção internacional e ficam em inglês. A regra é
declarada aqui justamente para não ser aplicada de forma inconsistente.

---

## 5.14 O que esta arquitetura não é

Para deixar explícito que a simplicidade foi escolhida, não sofrida:

- **Não é microsserviços.** Um domínio, um banco, um artefato. Dividir aqui
  criaria transação distribuída para resolver um problema que não existe.
- **Não é event-driven.** Não há barramento nem publicação de eventos de domínio
  para terceiros. Há uma fila de trabalho, que é outra coisa.
- **Não é CQRS.** Leitura e escrita usam o mesmo modelo. A carga de leitura é
  irrisória.
- **Não é DDD tático completo.** Sem agregados formais, sem repositórios por
  agregado, sem eventos de domínio. Há entidades com invariantes e uma máquina de
  estados — que é o que o problema pede.
- **Não tem cache.** Nada é lido com frequência suficiente para justificar
  invalidação.

Cada um desses é uma resposta possível a "mas e se crescer?" — e a resposta está
em [13](13-escalabilidade.md), com o gatilho que faria cada um valer a pena.
