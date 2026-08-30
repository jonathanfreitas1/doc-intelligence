# 06 — Contrato da API

Só os endpoints necessários para a fatia vertical. Os de conferência estão no
fim, marcados como **especificados e não implementados** — para que a decisão de
escopo fique visível em vez de parecer esquecimento.

- Prefixo de versão na URL: `/v1`. Consumidores são sistemas internos que não
  atualizam ao mesmo tempo; precisam de um caminho de migração.
- Autenticação: `Authorization: Bearer <chave-de-api>` em tudo, exceto `/health`
  ([ADR-012](adr/ADR-012-autenticacao.md)).
- Toda resposta inclui `X-Correlation-Id`, ecoando o header de mesmo nome se o
  cliente enviou, ou gerando um. É o que liga a resposta ao log e às tentativas.
- Datas em ISO-8601 UTC.
- Nomes de campo em `camelCase`.

---

## Formato de erro

Um só formato, em toda a API:

```json
{
  "erro": {
    "codigo": "TIPO_ARQUIVO_NAO_SUPORTADO",
    "mensagem": "Tipo de arquivo não suportado. Aceitos: JPEG, PNG, WebP, HEIC, PDF.",
    "correlationId": "01JD8F2K3M4N5P6Q7R8S9T0V1W",
    "detalhes": { "detectado": "application/zip" }
  }
}
```

`codigo` é contrato estável e versionado junto com a API. `mensagem` é para
humano e pode mudar sem aviso — **consumidor que programa contra a mensagem está
errado, e isso está documentado para que a culpa seja dele.** `detalhes` é
opcional e **nunca contém dado pessoal**.

### Catálogo de códigos

| Código | HTTP | Quando |
|---|---|---|
| `NAO_AUTENTICADO` | 401 | Credencial ausente ou inválida |
| `NAO_AUTORIZADO` | 403 | Credencial válida sem permissão para a operação |
| `REQUISICAO_INVALIDA` | 400 | Corpo ou parâmetro malformado |
| `ARQUIVO_AUSENTE` | 400 | Multipart sem a parte `arquivo` |
| `ARQUIVO_VAZIO` | 400 | Zero bytes |
| `TIPO_ARQUIVO_NAO_SUPORTADO` | 415 | Magic bytes fora da lista branca |
| `ARQUIVO_MUITO_GRANDE` | 413 | Acima de 25 MB |
| `DOCUMENTO_NAO_ENCONTRADO` | 404 | Id inexistente |
| `ARQUIVO_INDISPONIVEL` | 410 | Documento existe, blob não (expurgo futuro ou falha de storage) |
| `ESTADO_INVALIDO` | 409 | Operação incompatível com o estado atual |
| `CONFLITO_DE_VERSAO` | 409 | Lock otimista: alguém alterou antes |
| `CURSOR_INVALIDO` | 400 | Cursor de paginação corrompido |
| `LIMITE_DE_TAXA` | 429 | Vazão de ingestão excedida |
| `ERRO_INTERNO` | 500 | Inesperado — sempre com `correlationId` |

---

## `POST /v1/documentos`

**Objetivo.** Receber um documento e agendar seu processamento. Responde antes de
processar.

**Request** — `multipart/form-data`

| Parte | Tipo | Obrig. | Observação |
|---|---|---|---|
| `arquivo` | binário | ✅ | JPEG, PNG, WebP, HEIC ou PDF; até 25 MB |
| `canal` | texto | ❌ | `whatsapp` \| `email` \| `presencial` \| `api` (padrão) — proveniência |
| `referenciaExterna` | texto | ❌ | Id do sistema de origem, para reconciliação. **Não deve conter dado pessoal** (RNF-25) |

Header opcional: `Idempotency-Key` — ver [09](09-idempotencia-e-duplicidade.md).

**Response `202 Accepted`** (documento novo) — header `Location: /v1/documentos/{id}`

```json
{
  "id": "01JD8EXAMPLE0000000000000",
  "estado": "RECEBIDO",
  "duplicado": false,
  "hashConteudo": "sha256:3b1f…",
  "recebidoEm": "2026-08-30T12:00:00Z",
  "consultarEm": "/v1/documentos/01JD8EXAMPLE0000000000000"
}
```

**Response `200 OK`** (duplicata — mesmo conteúdo já recebido antes)

```json
{
  "id": "01JD8ANTERIOR000000000000",
  "estado": "PROCESSADO",
  "duplicado": true,
  "hashConteudo": "sha256:3b1f…",
  "recebidoEm": "2026-08-29T09:14:02Z",
  "totalDeRecebimentos": 3,
  "consultarEm": "/v1/documentos/01JD8ANTERIOR000000000000"
}
```

**Códigos:** `202` novo · `200` duplicata · `400` `ARQUIVO_AUSENTE`,
`ARQUIVO_VAZIO`, `REQUISICAO_INVALIDA` · `401` · `413` · `415` · `429` · `500`

**Regras de negócio**

1. O tipo é determinado pelos **magic bytes**, não pela extensão nem pelo
   `Content-Type` declarado (RNF-15).
2. O limite de tamanho é aplicado **durante** o streaming; a requisição é abortada
   sem consumir o corpo inteiro (RNF-19).
3. Duplicata **não** cria documento novo, **não** enfileira processamento e
   **não** custa nada — mas **registra o recebimento**, porque "foi enviado três
   vezes" é informação de negócio.
4. Documento, recebimento e tarefa nascem na mesma transação (RF-M4).
5. `202` significa: o documento está durável. Nunca se responde `202` antes do
   commit.

**Por que `200` e não `409` na duplicata.** Reenviar é comportamento **esperado** —
o enunciado diz isso explicitamente. Devolver erro obrigaria todo cliente a tratar
um caminho de exceção para um caso normal, e clientes tratam mal caminhos de
exceção. `200` + `duplicado: true` é informativo sem ser punitivo. A distinção
`202`/`200` já diz ao cliente atento o que aconteceu.

---

## `GET /v1/documentos/{id}`

**Objetivo.** Obter o estado e o resultado de um documento. É o endpoint de
polling.

**Response `200 OK`**

```json
{
  "id": "01JD8EXAMPLE0000000000000",
  "estado": "PROCESSADO",
  "arquivo": {
    "nomeOriginal": "IMG_20260830_0912.jpg",
    "mimeType": "image/jpeg",
    "tamanhoBytes": 4823019,
    "hashConteudo": "sha256:3b1f…"
  },
  "classificacao": {
    "tipo": "COMPROVANTE_RESIDENCIA",
    "confianca": 0.96
  },
  "extracao": {
    "versao": 1,
    "origem": "IA",
    "campos": {
      "titular":      { "valor": "M*** DE S***",     "confianca": 0.94 },
      "logradouro":   { "valor": "R*** DAS F***, 128", "confianca": 0.91 },
      "cep":          { "valor": "01310-100",         "confianca": 0.98 },
      "dataEmissao":  { "valor": "2026-07-15",        "confianca": 0.88 }
    },
    "extraidoEm": "2026-08-30T12:00:41Z"
  },
  "nomeProposto": "2026-07-15_COMPROVANTE-RESIDENCIA_12345678909_MARIA-SOUZA.jpg",
  "roteamento": {
    "destino": "AUTOMATICO",
    "motivo": null
  },
  "processamento": {
    "tentativas": 1,
    "duracaoTotalMs": 18422,
    "modelo": "mock-extrator@1.0.0",
    "promptClassificacao": "classificacao@v3",
    "promptExtracao": "comprovante-residencia@v2",
    "schemaVersao": 1
  },
  "recebimentos": [
    { "canal": "whatsapp", "recebidoEm": "2026-08-30T12:00:00Z" }
  ],
  "criadoEm": "2026-08-30T12:00:00Z",
  "atualizadoEm": "2026-08-30T12:00:41Z"
}
```

Quando `estado` for `RECEBIDO` ou `EM_PROCESSAMENTO`, `classificacao`, `extracao`
e `nomeProposto` vêm `null`.

Quando `estado` for `AGUARDANDO_CONFERENCIA`:

```json
"roteamento": {
  "destino": "CONFERENCIA",
  "motivo": "CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR",
  "camposEmDuvida": ["dataEmissao"]
}
```

Motivos possíveis: `CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR`,
`CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR`, `CAMPO_OBRIGATORIO_AUSENTE`,
`TIPO_DESCONHECIDO`, `TIPO_NAO_PROCESSAVEL_POR_IA` (RNF-27),
`FALHA_DE_PROCESSAMENTO`.

Quando `estado` for `FALHA_PERMANENTE`:

```json
"falha": {
  "categoria": "INDISPONIVEL",
  "tentativas": 3,
  "ultimaTentativaEm": "2026-08-30T12:04:11Z",
  "podeReprocessar": true
}
```

**Códigos:** `200` · `401` · `404 DOCUMENTO_NAO_ENCONTRADO` · `500`

**Regras de negócio**

1. O corpo **nunca** inclui o binário.
2. Só a extração **vigente** aparece. O histórico é auditoria e não polui a
   consulta operacional (RF-E: endpoint dedicado).
3. `processamento` traz modelo, prompts e versão de schema **na resposta**, não
   só no banco: é o que permite a um sistema consumidor decidir se confia no dado.
4. **Os valores exibidos acima aparecem mascarados apenas neste documento.** Na
   resposta real vão em claro — é o propósito do endpoint. O mascaramento
   obrigatório é no **log** (RNF-24), não na resposta.

---

## `GET /v1/documentos`

**Objetivo.** Listar documentos processados, com filtro.

**Query**

| Parâmetro | Tipo | Padrão | Observação |
|---|---|---|---|
| `estado` | enum, repetível | todos | `?estado=PROCESSADO&estado=FALHA_PERMANENTE` |
| `tipo` | enum, repetível | todos | |
| `de` / `ate` | ISO-8601 | — | Sobre `criadoEm` |
| `destino` | enum | — | `AUTOMATICO` \| `CONFERENCIA` |
| `limite` | int 1..100 | 50 | |
| `cursor` | opaco | — | Do `proximoCursor` da página anterior |

**Response `200 OK`**

```json
{
  "itens": [
    {
      "id": "01JD8EXAMPLE0000000000000",
      "estado": "PROCESSADO",
      "tipo": "COMPROVANTE_RESIDENCIA",
      "nomeProposto": "2026-07-15_COMPROVANTE-RESIDENCIA_…jpg",
      "confiancaMinima": 0.88,
      "destino": "AUTOMATICO",
      "criadoEm": "2026-08-30T12:00:00Z"
    }
  ],
  "proximoCursor": "eyJjIjoiMjAyNi0wOC0zMFQxMjowMDowMFoiLCJpIjoiMDFKRDgifQ==",
  "temMais": true
}
```

**Códigos:** `200` · `400 CURSOR_INVALIDO`/`REQUISICAO_INVALIDA` · `401` · `500`

**Regras de negócio**

1. **Paginação por cursor (keyset)**, sobre `(criadoEm DESC, id DESC)`. Não
   `offset`: com inserção contínua — e este sistema insere o tempo todo —
   `offset` pula e repete registros entre páginas. O cursor é a codificação da
   última chave lida.
2. Não há `total`. Contar o conjunto inteiro a cada página é caro e o número
   estaria errado no instante seguinte. `temMais` responde a pergunta que o
   cliente realmente tem.
3. A listagem é resumida de propósito: campos extraídos não vêm aqui. Quem
   precisa dos campos busca o documento — e assim a listagem não vira um
   vazamento em massa de dado pessoal.

---

## `GET /v1/documentos/{id}/arquivo`

**Objetivo.** Obter o binário original.

**Response `200 OK`** — corpo binário, com:
- `Content-Type` real do arquivo
- `Content-Disposition: attachment; filename="<nomeProposto>"` (ou o nome
  original, se ainda não houver proposto)
- `ETag` com o hash do conteúdo

**Códigos:** `200` · `401` · `404` · `410 ARQUIVO_INDISPONIVEL` · `500`

**Regras.** Autenticado como todo o resto. Em produção, este endpoint precisa de
log de acesso (RNF-23) — é o único que expõe o documento inteiro. Registrado como
lacuna consciente do MVP.

---

## `POST /v1/documentos/{id}/reprocessar`

**Objetivo.** Rodar de novo — depois de mudar prompt, trocar versão de modelo, ou
recuperar de uma falha permanente.

**Request** (opcional)

```json
{ "motivo": "prompt de contracheque atualizado para v4" }
```

**Response `202 Accepted`**

```json
{ "id": "01JD8…", "estado": "RECEBIDO", "tarefaId": "01JD9…" }
```

**Códigos:** `202` · `401` · `404` · `409 ESTADO_INVALIDO` (já há processamento em
curso) · `500`

**Regras de negócio**

1. Reprocessar **ignora deliberadamente** a guarda de idempotência (RNF-43) — o
   objetivo é justamente pagar de novo por um resultado novo.
2. A extração anterior é preservada; a nova vira vigente
   ([ADR-008](adr/ADR-008-extracoes-imutaveis.md)).
3. Se houver correção humana vigente, ela **não** é sobrescrita automaticamente:
   a nova extração da IA entra como versão, e a humana continua vigente. Trabalho
   humano não é descartado por um reprocessamento automático. *(Regra que só vale
   quando a conferência existir; documentada agora para não ser decidida no
   improviso depois.)*
4. `motivo` é gravado na auditoria. Reprocessamento sem motivo registrado vira um
   mistério em três meses.

---

## `GET /health` e `GET /health/pronto`

`/health` → `200 {"status":"ok"}` se o processo responde. Sem autenticação. É
para o orquestrador decidir **reiniciar**.

`/health/pronto` → `200` se banco e armazenamento respondem; `503
{"status":"indisponivel","dependencias":{"banco":"ok","armazenamento":"falha"}}`
caso contrário. É para o orquestrador decidir **mandar tráfego**.

São separados porque respondem a perguntas diferentes: um processo vivo mas sem
banco não deve receber tráfego, e também não deve ser reiniciado — reiniciar não
conserta o banco.

---

## Especificados, **não implementados** no MVP

Documentados para que a fatia seguinte não seja projetada do zero, e para deixar
claro que a ausência é escopo, não esquecimento. Justificativa em
[Q6](00-hipoteses-e-perguntas.md) e [10](10-concorrencia.md).

### `POST /v1/conferencia/proximo`
Reivindica atomicamente o próximo item da fila para o conferente autenticado, com
lease de 15 minutos. `200` com o item · `204` se a fila está vazia. **Não existe
"escolher item da lista"** — é o que elimina a colisão por construção.

### `POST /v1/conferencia/{id}/renovar` e `/liberar`
Estende ou devolve a reserva. `409` se a reserva já expirou e foi tomada por
outra pessoa.

### `PATCH /v1/documentos/{id}/extracao`
Grava a correção humana. Exige `If-Match` com a versão da extração; `409
CONFLITO_DE_VERSAO` se alguém alterou nesse intervalo. Cria **nova versão**, não
sobrescreve. Registra autor, momento e diferença campo a campo.

### `GET /v1/documentos/{id}/historico`
Todas as versões de extração e todas as tentativas, para auditoria.

### `POST /v1/webhooks` e `POST /v1/reprocessamentos` (em lote)
RF-E9 e RF-E10.
