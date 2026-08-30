# 15 — A fatia vertical

## 15.1 Exatamente o que será implementado

```
   POST /v1/documentos          →   worker            →   GET /v1/documentos/{id}
   (receber + deduplicar            (processar com        (consultar resultado)
    + persistir)                     extrator mock)
                                                          GET /v1/documentos
                                                          (listar)
```

Uma frase: **um documento entra por HTTP, é deduplicado por hash, persistido,
processado de forma assíncrona por um extrator mock que sabe falhar, roteado por
confiança, e consultável com toda a sua procedência.**

Tudo o que está fora está em [ADR-014](adr/ADR-014-fora-de-escopo.md).

---

## 15.2 O fluxo, ponta a ponta

```
 CLIENTE                    API                         BANCO/DISCO           WORKER
    │                        │                              │                    │
    ├─ POST multipart ──────►│                              │                    │
    │                        ├─ autentica                   │                    │
    │                        ├─ streaming:                  │                    │
    │                        │    SHA-256 + magic bytes     │                    │
    │                        │    + limite de tamanho       │                    │
    │                        ├─ grava blob ────────────────►│                    │
    │                        ├─ TX: documento               │                    │
    │                        │      + recebimento           │                    │
    │                        │      + tarefa ──────────────►│                    │
    │◄─ 202 + id ────────────┤                              │                    │
    │                        │                              │◄─ claim ───────────┤
    │                        │                              │   (SKIP LOCKED)    │
    │                        │                              │                    ├─ guarda de
    │                        │                              │                    │  idempotência
    │                        │                              │◄─ tentativa ───────┤
    │                        │                              │   (classificação)  │
    │                        │                              │                    ├─ mock
    │                        │                              │◄─ tentativa ───────┤
    │                        │                              │   (extração)       │
    │                        │                              │                    ├─ valida schema
    │                        │                              │                    ├─ política de
    │                        │                              │                    │  confiança
    │                        │                              │                    ├─ gera nome
    │                        │                              │◄─ extração ────────┤
    │                        │                              │   + estado final   │
    ├─ GET /documentos/{id} ►│                              │                    │
    │◄─ resultado ───────────┤◄─────────────────────────────┤                    │
```

---

## 15.3 Componentes envolvidos

### `domain` (sem I/O)
- `Documento` com máquina de estados (transições válidas explícitas)
- `TipoDocumento` (7 tipos + `DESCONHECIDO`) e schema de campos por tipo (H2)
- `PoliticaDeConfianca` — função pura, [08](08-processamento-ia.md)
- `GeradorDeNome` — função pura, [ADR-009](adr/ADR-009-nome-deterministico.md)
- `CategoriaDeErro`, `MotivoDeRoteamento`

### `ports`
`DocumentoRepositorio` · `ArmazenamentoDeArquivos` · `FilaDeTrabalho` ·
`ExtratorDeDocumento` · `Relogio` · `Registrador`

### `application`
`ReceberDocumento` · `ProcessarDocumento` · `ConsultarDocumento` ·
`ListarDocumentos` · `ReprocessarDocumento`

### `infrastructure`
`PostgresDocumentoRepositorio` · `PostgresFilaDeTrabalho` (com `SKIP LOCKED`,
lease e coletor de órfãs) · `ArmazenamentoEmDisco` · **`ExtratorMock`** ·
`RegistradorPino`

### `interfaces/http`
Rotas, autenticação por chave, validação Zod, mapeamento de erro, correlation id.

### `worker`
Laço de claim → executar → concluir/reagendar; coletor de tarefas órfãs.

---

## 15.4 Endpoints

| Método | Rota | Entra no MVP |
|---|---|---|
| `POST` | `/v1/documentos` | ✅ |
| `GET` | `/v1/documentos/{id}` | ✅ |
| `GET` | `/v1/documentos` | ✅ |
| `GET` | `/v1/documentos/{id}/arquivo` | ✅ |
| `POST` | `/v1/documentos/{id}/reprocessar` | ✅ |
| `GET` | `/health`, `/health/pronto` | ✅ |

Contrato completo em [06](06-api.md).

---

## 15.5 Entidades

`documento` · `recebimento` · `tarefa` · `tentativa_processamento` · `extracao` ·
`evento_auditoria` · `item_conferencia` (criada e alimentada; sem endpoints).

Detalhamento em [07](07-modelo-de-dados.md).

---

## 15.6 O extrator mock

**Ele é o segundo componente mais importante da fatia**, depois do domínio. Um
mock trivial deixaria todos os caminhos de falha sem teste — e os caminhos de
falha são metade do valor desta arquitetura.

Requisitos do mock:

| Requisito | Por quê |
|---|---|
| **Determinístico por hash de entrada** | Mesmo arquivo, mesma resposta. Sem isso os testes ficam intermitentes, e uma suíte em que ninguém confia é pior que nenhuma |
| Latência configurável (faixa) | Exercita o comportamento sob 5–40 s |
| Cada categoria de erro produzível sob comando | Cobre toda a tabela de [08](08-processamento-ia.md) |
| `falharNasPrimeirasN` | Testa retry que sucede na 3ª (CA4) |
| Latência acima do timeout | Testa o caminho de timeout (CA6) |
| Confiança forçada | Testa o roteamento para conferência (CA3) |
| Resposta malformada | Testa `SCHEMA_INVALIDO` |
| Custo simulado | Testa a contabilidade |
| **Contador de chamadas exposto** | Permite **provar** que a deduplicação não chamou o fornecedor (CA2) |
| Metadados completos | O mock respeita o mesmo contrato do adaptador real |

Cenários pré-definidos em arquivo, escolhidos por variável de ambiente:
`sucesso-rapido`, `sucesso-lento`, `baixa-confianca`, `falha-transitoria`,
`falha-permanente`, `timeout`, `schema-invalido`, `recusa`.

---

## 15.7 Critérios de aceite

Cada um é verificável e vira teste automatizado.

| # | Critério | Verifica |
|---|---|---|
| **CA1** | Upload de JPEG válido → `202` com id e `RECEBIDO`; em até 60 s, `GET` mostra `PROCESSADO`, com tipo, campos, confianças e nome proposto | O caminho feliz ponta a ponta |
| **CA2** | Mesmo arquivo 3× → 1 documento, 3 recebimentos, `200` + `duplicado: true` nas repetições, e **contador do mock = 2** (classificação + extração, uma vez) | RF-M3, RNF-40, [ADR-007](adr/ADR-007-deduplicacao-hash.md) |
| **CA3** | Mock com confiança 0,4 → `AGUARDANDO_CONFERENCIA`, motivo `CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR`, `camposEmDuvida` preenchido, item em `item_conferencia` | RF-M9 |
| **CA4** | Mock falha 2× com `INDISPONIVEL`, sucede na 3ª → `PROCESSADO`, **3 tentativas** registradas com categorias corretas, backoff observável nos intervalos | RF-M11, [ADR-016](adr/ADR-016-retry-e-erros.md) |
| **CA5** | Mock sempre falha → `FALHA_PERMANENTE` após 3, com categoria e `podeReprocessar: true` | RF-M11 |
| **CA6** | Mock demora acima do timeout → tentativa com `TIMEOUT`, **conexão abortada**, retry agendado | RNF-48 |
| **CA7** | `.exe` renomeado para `.pdf` → `415`; 30 MB → `413`; arquivo vazio → `400`. **Nada persistido em nenhum dos três** | RF-M2, RNF-15/19 |
| **CA8** | `GET` de id inexistente → `404` com `DOCUMENTO_NAO_ENCONTRADO` e `correlationId` | RF-M18 |
| **CA9** | Percorrer 120 documentos por cursor, com inserções concorrentes, **não pula nem repete** | RF-M15 |
| **CA10** | 4 workers, 100 tarefas → cada uma executada **exatamente uma vez** | RNF-44, [10](10-concorrencia.md) |
| **CA11** | Fluxo completo com valores-sentinela → **nenhuma sentinela aparece no log** | RF-M21, RNF-24 |
| **CA12** | Toda tentativa registra fornecedor, modelo solicitado e reportado, prompt id e hash, versão do schema, duração e custo | RF-M19, RNF-36 |
| **CA13** | `POST /reprocessar` → 2 extrações, 1 vigente, motivo na auditoria, **fornecedor chamado de novo** (exceção intencional à guarda) | RF-M13, RNF-43 |
| **CA14** | Tarefa com lease expirado é recuperada por outro worker e **não gera segunda cobrança** (guarda de idempotência) | RNF-41, RNF-51 |
| **CA15** | Dois `POST` simultâneos do mesmo arquivo → 1 documento, 2 recebimentos, sem erro `500` | RNF-45 |
| **CA16** | Tipo na lista de proibidos → `AGUARDANDO_CONFERENCIA` com `TIPO_NAO_PROCESSAVEL_POR_IA` e **contador do mock = 0** | RNF-27 |
| **CA17** | `docker compose up` + comando de migração → sistema no ar em menos de 5 min, em máquina limpa | RNF-62 |

**Os critérios que mais importam são CA2, CA10, CA11 e CA14** — cada um prova uma
propriedade que a documentação apenas afirma.

---

## 15.8 Testes

### Unitários de domínio (sem I/O, rápidos)
`PoliticaDeConfianca` (todas as combinações de limiar, campo ausente, tipo
desconhecido, tipo proibido) · `GeradorDeNome` (acentos, campo faltante, nome
longo, caractere inválido, nome reservado do Windows) · máquina de estados
(transições válidas e inválidas) · categorização de erro.

### Unitários de aplicação (com adaptadores em memória)
Cada caso de uso, incluindo os caminhos de falha. Sem banco, sem disco.

### Integração (Postgres real, via Testcontainers)
Repositório · unicidade de hash sob concorrência · claim com `SKIP LOCKED` ·
lease e coletor de órfãs · índice único parcial de extração vigente · paginação
por cursor sob inserção.

### Contrato da porta (a suíte mais valiosa)
Uma suíte que roda contra **qualquer** implementação de `ExtratorDeDocumento`,
verificando: respeita o timeout e aborta; categoriza cada erro corretamente; valida
o schema; preenche todos os metadados.

Hoje roda contra o mock. Quando o adaptador real existir, roda contra ele sem uma
linha nova — e é isso que transforma "a porta protege o sistema" de afirmação em
teste. É a peça que sustenta o requisito de desacoplamento do enunciado.

### Ponta a ponta (HTTP + worker reais)
CA1 a CA9, CA13, CA15, CA16.

### Testes específicos que costumam faltar
- **Concorrência** (CA10): N workers reais em paralelo.
- **Privacidade** (CA11): varredura de log por sentinelas.
- **Idempotência sob reentrega** (CA14).
- **Custo**: soma de `custo_estimado_micros` bate com o número de chamadas do mock.

### O que não terá teste, e por quê
Sem teste de carga (o volume é pequeno e o mock não representa a latência real do
fornecedor), sem teste de mutação, sem teste de contrato de consumidor (não há
consumidor real ainda). Registrado para que a ausência seja escolha.

---

## 15.9 Definição de pronto

A fatia está pronta quando:

1. CA1 a CA17 passam;
2. `docker compose up` + migração levantam o sistema em menos de 5 minutos numa
   máquina limpa;
3. o lint de dependência reprova qualquer import de `infrastructure` dentro de
   `domain`;
4. o README explica: como rodar, como trocar o mock pelo adaptador real, e o que
   **não** foi implementado;
5. toda divergência em relação a esta especificação está registrada em
   `docs/DIVERGENCIAS.md` — nunca corrigida em silêncio na especificação.
