# 03 — Requisitos não funcionais

Requisito não funcional sem número é opinião. Onde eu não tinha número do
enunciado, propus um alvo e marquei como hipótese (H5), para que exista algo
verificável e negociável.

---

## Disponibilidade

| | Alvo | Como se sustenta |
|---|---|---|
| **RNF-01** | A API de **recebimento** deve continuar aceitando documentos mesmo com o fornecedor de IA totalmente fora do ar. | O recebimento não depende da IA. O documento entra na fila e espera. Isso é o principal benefício arquitetural do assíncrono: a indisponibilidade do terceiro vira **atraso**, não **perda**. |
| **RNF-02** | Perda de documento recebido: **zero**. Uma vez respondido `202`, o documento existe. | Blob gravado e commit transacional antes de responder ([ADR-001](adr/ADR-001-processamento-assincrono.md)). |
| **RNF-03** | Reinício de worker no meio de um processamento não perde nem duplica trabalho. | Lease com expiração + verificação de idempotência antes da chamada paga (RF-M12). |
| **RNF-04** | Janela de manutenção do worker não afeta o recebimento. | Processos separados, comunicação só pela fila no banco. |

**Não prometido:** alta disponibilidade do banco. Uma instância de PostgreSQL é
ponto único de falha e isso está aceito conscientemente — em produção,
réplica/managed service. Registrado em [ADR-002](adr/ADR-002-postgres-como-fila.md).

---

## Performance

| | Alvo | Observação |
|---|---|---|
| **RNF-05** | `POST /v1/documentos` responde em **< 1 s** (p95) para arquivo de até 25 MB. | O trabalho síncrono é: validar, hashear em streaming, gravar blob, uma transação curta. |
| **RNF-06** | `GET /v1/documentos/{id}` em **< 100 ms** (p95). | Consulta por chave primária + join pequeno. |
| **RNF-07** | `GET /v1/documentos` em **< 300 ms** (p95) para páginas de 50. | Paginação por keyset e índice `(criado_em desc, id)`. |
| **RNF-08** | Tempo total upload → resultado disponível: **< 3 min** (p95) em operação normal (H5). | Domina a latência do fornecedor (5–40 s) + fila. |
| **RNF-09** | Nenhum arquivo é carregado inteiro em memória. | Hash e gravação em streaming; limite de memória por requisição independe do tamanho do arquivo. |

---

## Escalabilidade

| | Alvo |
|---|---|
| **RNF-10** | Absorver o pico declarado (800 documentos/dia, ~60% entre 9h e 11h) sem backlog residual ao fim do dia, com **no máximo 4 workers**. Cálculo em [13](13-escalabilidade.md). |
| **RNF-11** | Escalar horizontalmente adicionando processos de worker, **sem mudança de código e sem coordenação externa**. |
| **RNF-12** | A vazão do sistema é limitada pelo fornecedor de IA, não pela aplicação. Se não for, é bug. |
| **RNF-13** | Um cenário ×10 deve ser atendido pela mesma arquitetura, trocando adaptadores (storage e fila), não o núcleo. |

---

## Segurança

| | Requisito | MVP? |
|---|---|---|
| **RNF-14** | Toda rota autenticada, exceto `/health`. | ✅ |
| **RNF-15** | Tipo de arquivo determinado por magic bytes, nunca por extensão ou header declarado. | ✅ |
| **RNF-16** | Nome do arquivo enviado pelo usuário **nunca** compõe um caminho no sistema de arquivos. Chave de armazenamento é gerada (UUID). | ✅ |
| **RNF-17** | Blobs fora de qualquer diretório servido estaticamente. | ✅ |
| **RNF-18** | Segredos apenas por variável de ambiente; `.env` fora do versionamento; `.env.example` documentado. | ✅ |
| **RNF-19** | Limite de tamanho aplicado em streaming, abortando antes de consumir o corpo inteiro. | ✅ |
| **RNF-20** | TLS obrigatório. | Terminado no ingress — fora da aplicação, registrado. |
| **RNF-21** | Criptografia em repouso de blobs e de colunas sensíveis. | ❌ Produção. |
| **RNF-22** | Autenticação federada (OIDC) e papéis por usuário. | ❌ Produção ([ADR-012](adr/ADR-012-autenticacao.md)). |
| **RNF-23** | Registro de quem acessou o arquivo original de um documento. | ❌ Produção — mas é o controle que mais falta para dado sensível. |

---

## Privacidade

| | Requisito | MVP? |
|---|---|---|
| **RNF-24** | **Nenhum dado pessoal em log.** Nem conteúdo, nem valor extraído, nem nome de arquivo original (pode conter nome da pessoa). | ✅ — com teste automatizado (RF-M21) |
| **RNF-25** | Nenhum dado pessoal em URL, query string ou chave de idempotência. | ✅ |
| **RNF-26** | Minimização: enviar ao fornecedor apenas o documento, sem metadados do cliente. | ✅ |
| **RNF-27** | O sistema deve permitir marcar tipos de documento como **proibidos de sair** para o fornecedor externo. | ⚠️ Estrutura no MVP (a lista existe e é respeitada), conteúdo a definir com o escritório. |
| **RNF-28** | Retenção definida e expurgo automatizado. | ❌ Produção (H8) — as datas necessárias já são gravadas. |
| **RNF-29** | Contrato de tratamento de dados com o fornecedor; garantia de não-treinamento; região de processamento conhecida. | ❌ Não é técnico. [ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md). |

---

## Observabilidade

| | Requisito | MVP? |
|---|---|---|
| **RNF-30** | Log estruturado (JSON), com `correlation_id` que atravessa a fronteira assíncrona. | ✅ |
| **RNF-31** | Todo evento relevante do ciclo de vida é nomeado e emitido ([11](11-observabilidade.md)). | ✅ |
| **RNF-32** | Latência, custo e resultado de **cada** chamada ao fornecedor ficam em tabela consultável, não só em log. | ✅ — log é efêmero; custo é dado de negócio |
| **RNF-33** | É possível responder, por SQL, quanto se gastou ontem, por modelo e por versão de prompt. | ✅ |
| **RNF-34** | Métricas exportadas para Prometheus/OTel. | ❌ Produção. |
| **RNF-35** | Tracing distribuído. | ❌ Dois processos não justificam. |

---

## Rastreabilidade

| | Requisito | MVP? |
|---|---|---|
| **RNF-36** | Para qualquer campo extraído, é possível dizer: qual modelo, qual versão de prompt, qual tentativa, em que momento, com que confiança. | ✅ |
| **RNF-37** | Correções humanas nunca sobrescrevem: geram nova versão da extração, preservando a anterior ([ADR-008](adr/ADR-008-extracoes-imutaveis.md)). | ✅ (estrutura; a correção em si é RF-E2) |
| **RNF-38** | Trilha de auditoria append-only, sem update nem delete. | ✅ |
| **RNF-39** | É possível listar todos os documentos processados por uma versão específica de prompt (para reprocessar após corrigir um prompt ruim). | ✅ |

---

## Idempotência

| | Requisito |
|---|---|
| **RNF-40** | Enviar o mesmo arquivo N vezes produz **um** documento e **uma** cobrança de IA. |
| **RNF-41** | Reentrega de uma tarefa da fila (lease expirado, worker morto) não gera cobrança duplicada. |
| **RNF-42** | A garantia de unicidade é do **banco** (índice único), não de um `SELECT` antes do `INSERT` — que tem corrida. |
| **RNF-43** | Reprocessamento explícito é a exceção intencional: ele **deve** chamar o fornecedor de novo, porque o objetivo é justamente um resultado novo. |

Detalhes em [09](09-idempotencia-e-duplicidade.md).

---

## Concorrência

| | Requisito |
|---|---|
| **RNF-44** | N workers nunca processam a mesma tarefa (`FOR UPDATE SKIP LOCKED`). |
| **RNF-45** | Dois uploads simultâneos do mesmo arquivo produzem um documento — resolvido por violação de índice único tratada, não por verificação prévia. |
| **RNF-46** | Duas pessoas na fila de conferência nunca recebem o mesmo item ([10](10-concorrencia.md)). |
| **RNF-47** | Escritas concorrentes na mesma extração são detectadas por lock otimista e recusadas com `409`, nunca aplicadas em cima da outra. |

---

## Tolerância a falhas

| | Requisito |
|---|---|
| **RNF-48** | Timeout duro por chamada ao fornecedor: **45 s** (fato: 5–40 s), com margem para o caso lento legítimo. |
| **RNF-49** | Retry só para erro transitório. Erro de validação e resposta fora do schema não entram em loop infinito. |
| **RNF-50** | Máximo de 3 tentativas, backoff exponencial com jitter. Depois, `FALHA_PERMANENTE` e o documento fica visível e reprocessável — não desaparece. |
| **RNF-51** | Worker morto libera a tarefa por expiração de lease, sem intervenção humana. |
| **RNF-52** | Falha do storage de blob no meio do recebimento não deixa registro órfão no banco. |
| **RNF-53** | Nenhum caminho de erro devolve `500` sem `correlation_id` na resposta. |

---

## Custo

| | Requisito |
|---|---|
| **RNF-54** | Custo estimado por chamada é gravado por tentativa. Sem isso, custo não é gerenciável. |
| **RNF-55** | Nenhuma chamada ao fornecedor sem que exista um documento persistido que a justifique. |
| **RNF-56** | Duplicata não custa nada. |
| **RNF-57** | Retry é limitado — retry infinito contra fornecedor instável é uma fatura, não uma estratégia. |
| **RNF-58** | Deve existir um teto diário configurável de gasto que, ao ser atingido, **pausa o consumo da fila** em vez de continuar gastando. ⚠️ *Proposto como MVP simples (uma checagem por SQL antes do claim); é o tipo de proteção barata que só se lamenta não ter depois.* |

---

## Manutenção

| | Requisito |
|---|---|
| **RNF-59** | Trocar de fornecedor de IA implica escrever **um** adaptador, sem tocar em domínio, aplicação ou API. |
| **RNF-60** | Mudar um prompt não exige migração de banco nem deploy de schema. |
| **RNF-61** | A camada de domínio não importa nada de infraestrutura — verificável por lint de dependência, não por disciplina. |
| **RNF-62** | Subir o projeto do zero: `docker compose up` + um comando de migração. Um avaliador precisa conseguir rodar em menos de 5 minutos. |
| **RNF-63** | A suíte de testes roda sem rede e sem credencial de fornecedor. |

---

## Versionamento do modelo de IA

| | Requisito |
|---|---|
| **RNF-64** | O modelo é **sempre pinado** em uma versão explícita. Nunca alias flutuante (`latest`), porque isso torna um resultado irreproduzível e uma regressão inexplicável. |
| **RNF-65** | Grava-se a versão que o fornecedor **reportou**, não só a que foi pedida — nem sempre são iguais. |
| **RNF-66** | Trocar de versão é mudança de configuração, registrada, e não invalida as extrações antigas: elas continuam válidas, marcadas com o modelo que as produziu. |
| **RNF-67** | Deve ser possível rodar dois modelos em paralelo sobre o mesmo documento para comparar (o modelo de dados permite: várias extrações, uma vigente). |

---

## Versionamento dos prompts

O enunciado diz que os prompts mudarão **diversas vezes no primeiro ano**. Isso é
um requisito de arquitetura, não um detalhe operacional.

| | Requisito |
|---|---|
| **RNF-68** | Prompts vivem em arquivos versionados no repositório, com identificador `{tipo}@v{n}` ([ADR-006](adr/ADR-006-prompts-versionados.md)). |
| **RNF-69** | Cada extração grava versão **e hash** do prompt usado. O hash pega a edição que alguém fez sem subir o número da versão. |
| **RNF-70** | Prompts são versionados **por tipo de documento**, para que mexer no prompt de contracheque não afete identidade. |
| **RNF-71** | O schema de saída é versionado junto e independentemente (`schema_versao`), porque mudar o formato de saída é uma quebra de contrato e mudar a redação do prompt não é. |
| **RNF-72** | É possível listar e reprocessar tudo que rodou com uma versão de prompt (RNF-39). |
