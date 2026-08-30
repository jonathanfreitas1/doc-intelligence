# 16 — Plano de implementação

Regra que organiza o plano: **cada etapa termina com algo verificável** — um teste
que passa, um comando que roda, uma resposta HTTP que dá para ver. Etapa que só
"prepara terreno" para a próxima é etapa mal cortada.

As etapas 1 a 9 formam a fatia vertical. A 10 é a próxima fatia, e só entra se o
escopo for ampliado ([ADR-010](adr/ADR-010-fila-conferencia-reserva.md)).

**Estimativas são relativas**, não em horas — o objetivo é mostrar a proporção
entre as etapas, não prometer prazo.

---

## Etapa 0 — Fundação · `P`

Repositório, TypeScript, lint com **regra de dependência entre camadas**,
`docker-compose.yml` (Postgres), scripts, CI que roda lint e testes,
`.env.example`, e esta documentação já versionada.

✅ **Verificável:** `docker compose up` sobe o Postgres; `npm test` roda (vazio) e
passa; o CI está verde.

> A regra de dependência entra **agora**, não no fim. Fronteira arquitetural
> adicionada depois é fronteira já violada.

---

## Etapa 1 — Domínio puro · `M`

Sem I/O nenhum. `TipoDocumento` e schemas de campos por tipo (H2); máquina de
estados de `Documento`; `PoliticaDeConfianca`; `GeradorDeNome`; `CategoriaDeErro`;
`MotivoDeRoteamento`.

✅ **Verificável:** testes unitários cobrindo todas as combinações de limiar,
campo ausente, tipo desconhecido, acento, nome longo, caractere inválido,
transição inválida de estado. **Zero dependência externa.**

> É a etapa mais valiosa por unidade de esforço: a regra que mais muda fica
> testada exaustivamente em milissegundos.

---

## Etapa 2 — Portas e adaptadores em memória · `P`

As seis portas; implementações em memória; `ReceberDocumento` funcionando contra
elas.

✅ **Verificável:** teste do caso de uso completo — incluindo duplicata — sem
banco, sem disco, sem rede.

---

## Etapa 3 — Persistência · `M`

Schema Prisma, migrações, `PostgresDocumentoRepositorio`. Índice único de hash;
índice único parcial de extração vigente; índices de listagem.

✅ **Verificável:** integração com Postgres real (Testcontainers); teste que dispara
a violação de unicidade concorrente e confirma que **um** documento é criado.

---

## Etapa 4 — Armazenamento e hash em streaming · `P`

`ArmazenamentoEmDisco`; cálculo de SHA-256 + detecção de magic bytes + limite de
tamanho, tudo em uma passada sobre o fluxo.

✅ **Verificável:** arquivo de 25 MB processado sem estourar a memória; `.exe`
renomeado detectado; limite abortando **antes** de consumir o corpo inteiro
(CA7).

---

## Etapa 5 — API de recebimento e consulta · `M`

`POST /v1/documentos`, `GET /v1/documentos/{id}`, autenticação, validação Zod,
mapeamento de erro, correlation id, `/health`.

✅ **Verificável:** CA1 (parcial — o documento fica em `RECEBIDO`), CA7, CA8, CA15.
**Já dá para usar com `curl`.**

> Primeira etapa em que existe um sistema, não só código.

---

## Etapa 6 — Fila e worker · `M`

`PostgresFilaDeTrabalho` com claim por `SKIP LOCKED`, lease, backoff via
`visivel_em`, coletor de órfãs. Processo worker com laço e desligamento gracioso.
Ainda sem IA: o worker apenas marca a tarefa como concluída.

✅ **Verificável:** **CA10** (4 workers, 100 tarefas, cada uma uma vez) e
recuperação de tarefa órfã por lease expirado.

> Etapa isolada de propósito: a mecânica de fila é a parte mais sutil do sistema
> e merece ser provada **antes** de haver IA no caminho para confundir o
> diagnóstico.

---

## Etapa 7 — Extrator mock e processamento · `G`

`ExtratorMock` completo ([15](15-fatia-vertical.md)) e `ProcessarDocumento`:
tentativas abertas antes da chamada, timeout com abort, categorização, retry com
backoff e jitter, guarda de idempotência, validação de schema, persistência da
extração.

✅ **Verificável:** CA1 completo, CA4, CA5, CA6, CA12, CA14.

> A maior etapa, e a que mais paga: aqui os caminhos de falha ganham teste.

---

## Etapa 8 — Roteamento, nome e listagem · `M`

Ligação da `PoliticaDeConfianca` e do `GeradorDeNome` ao fluxo; criação de
`item_conferencia`; `GET /v1/documentos` com filtros e cursor;
`GET /v1/documentos/{id}/arquivo`; `POST /reprocessar`.

✅ **Verificável:** CA3, CA9, CA13, CA16.

---

## Etapa 9 — Observabilidade, auditoria e documentação · `M`

Catálogo de eventos ([11](11-observabilidade.md)); correlation id atravessando a
fronteira; `evento_auditoria`; teste de vazamento de log; README final com como
rodar, como trocar o mock pelo real, e **o que não foi feito**.

✅ **Verificável:** **CA11** (sentinelas), CA17 (máquina limpa em 5 min), e as
consultas SQL de [11](11-observabilidade.md) respondendo.

**Fim da fatia vertical.**

---

## Etapa 10 — *(fora do MVP)* Conferência humana · `G`

`POST /conferencia/proximo` com reserva; renovar/liberar; `PATCH .../extracao` com
`If-Match`; auditoria de correção; tempo de conferência.

Só entra se o escopo for ampliado ([ADR-010](adr/ADR-010-fila-conferencia-reserva.md)).

---

## 16.1 Por que esta ordem

**Domínio antes de infraestrutura.** A regra de negócio fica testada e estável
antes de existir banco. Se algo estiver mal entendido no problema, descobre-se na
etapa 1, quando corrigir é barato.

**Fila (6) antes de IA (7).** É a parte mais sutil, e prová-la isoladamente evita
confundir bug de concorrência com bug de integração — dois problemas que se
disfarçam um do outro.

**API utilizável na etapa 5.** Metade do caminho, e já dá para `curl`. Isso
permite feedback antes do fim.

**Observabilidade no fim, mas não como enfeite.** O `correlation_id` e a estrutura
de tentativas nascem na etapa 6 e 7 (são modelo de dados); a etapa 9 fecha o
catálogo de eventos e prova a ausência de vazamento.

**Documentação como etapa, não como sobra.** Ela é parte da entrega.

---

## 16.2 O que fazer se o tempo apertar

Em ordem de sacrifício, do primeiro ao último:

1. `GET /documentos/{id}/arquivo` (CA5 do RF-M16) — o menos essencial.
2. `POST /reprocessar` — útil, não estrutural.
3. Filtros avançados da listagem (mantendo estado e paginação).
4. Alguns cenários do mock (mantendo `falha-transitoria` e `timeout`).

**O que não se sacrifica, em nenhuma hipótese:**

- deduplicação por hash (CA2) — é uma decisão central do desenho;
- teste de concorrência da fila (CA10) — é o requisito 10 do enunciado;
- teste de vazamento de log (CA11) — é o controle de privacidade que sobrevive à
  pressa;
- tabela de tentativas com versões (CA12) — é a rastreabilidade inteira;
- os caminhos de falha do processamento (CA4, CA5, CA6) — são o motivo de a
  arquitetura ser o que é.

Se o corte precisar chegar nessa segunda lista, o certo é **reduzir o número de
tipos de documento** (implementar dois em vez de sete) em vez de cortar
propriedades do sistema. Menos tipos com tudo funcionando é uma fatia; sete tipos
sem teste de concorrência é uma demonstração.

---

## 16.3 Regras de trabalho durante a implementação

1. **A especificação não muda em silêncio.** Divergência descoberta ao implementar
   vira entrada em `docs/DIVERGENCIAS.md`, com o que a especificação dizia, o que
   foi feito e por quê.
2. **ADR novo em vez de ADR editado.** Decisão que muda gera sucessor; a anterior
   fica `Substituída`.
3. **Hipótese confirmada ou derrubada é registrada** em
   [00](00-hipoteses-e-perguntas.md), com a data e o efeito.
4. **Cada etapa entra com seus testes.** Etapa sem teste não está concluída.
5. **Commits pequenos, na fronteira da etapa**, referenciando o requisito
   (`RF-M3`) ou o critério (`CA2`) que atendem — para que a rastreabilidade da
   especificação até o código exista no histórico.

---

## 16.4 Antes de escrever a etapa 1, responder

Duas perguntas de [00](00-hipoteses-e-perguntas.md) mudam **estrutura** e ficam
caras depois:

- **H4 — multi-tenant?** Se houver mais de um escritório, `escritorio_id` precisa
  entrar em todas as tabelas e em todos os índices únicos. Retrofit é caro.
- **H6 — um PDF é um documento?** Se PDFs com vários documentos grampeados forem
  comuns, o modelo de dados muda (`documento → páginas → documentos lógicos`) e
  esse é o risco R-19.

As demais (H1 padrão de nome, H2 campos por tipo) podem ser respondidas durante a
implementação sem retrabalho estrutural — o gerador de nome e os schemas são
justamente as peças desenhadas para absorver essa mudança.
