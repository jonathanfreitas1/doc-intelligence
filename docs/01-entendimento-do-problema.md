# 01 — Entendimento do problema

## 1.1 Qual problema estamos resolvendo

O escritório gasta **4 minutos de trabalho humano por documento** em uma
sequência que não produz valor jurídico nenhum: abrir, olhar, decidir o tipo,
renomear, ler campo por campo, digitar em planilha.

A 150 documentos/dia, isso é **10 horas de trabalho humano por dia** — mais de um
funcionário em tempo integral fazendo transcrição. Nos picos de 800 documentos,
são 53 horas de trabalho em um dia, o que é fisicamente impossível: o que
acontece de verdade nesses dias é que a fila atrasa, o documento fica sem
registro e o dado chega errado na planilha porque alguém apressou.

Então há dois problemas, e o segundo é o que dói:

1. **Custo:** transcrição manual consome uma pessoa inteira.
2. **Confiabilidade:** o processo não degrada bem. No pico, ele quebra em
   silêncio — sem fila visível, sem status, sem ninguém sabendo o que está
   pendente.

O sistema resolve os dois de formas diferentes. O primeiro, propondo tipo, campos
e nome. O segundo — que é o mais valioso e o menos citado no enunciado —
**dando existência a uma fila**: cada documento passa a ter um identificador, um
estado e um histórico. Mesmo que a IA errasse em 100% dos casos, ter a fila já
seria um ganho.

### O que o sistema explicitamente não faz

Ele **não substitui o humano**. Ele transforma "digitar tudo, sempre" em
"conferir o que foi proposto, às vezes". A métrica de sucesso do produto,
portanto, não é acurácia do modelo — é:

- **tempo humano médio por documento** (era 4 min);
- **taxa de auto-aprovação** (% que nunca precisou de toque humano);
- **taxa de erro em documento auto-aprovado** (o número perigoso — ver
  [Q1](00-hipoteses-e-perguntas.md)).

Um sistema com 95% de auto-aprovação e 8% de erro silencioso é pior que o
processo manual. Isso precisa estar mensurável desde a primeira versão, mesmo que
a medição seja manual no começo.

---

## 1.2 Atores

| Ator | Quem é | O que faz | É usuário do MVP? |
|---|---|---|---|
| **Remetente** | Cliente do escritório | Envia foto/PDF por WhatsApp ou e-mail. Não sabe que o sistema existe. | Não. Não tem contato com o sistema. |
| **Atendente** | Funcionário que recebe no balcão ou no WhatsApp | Hoje faz o processo inteiro. Passa a apenas **enviar** o arquivo. | Sim, indiretamente — é quem alimenta a API (ver H3). |
| **Conferente** | Duas pessoas do atendimento | Abre a fila de baixa confiança, corrige campos, aprova. | **Não no MVP** — projetado, não implementado ([10](10-concorrencia.md)). |
| **Sistemas internos** | Outros softwares do escritório | Consultam resultados por API para preencher processos, montar pastas, gerar planilhas. | Sim. São o consumidor primário da API de consulta. |
| **Operador do sistema** | Desenvolvedor/mantenedor | Troca prompt, troca versão do modelo, investiga falha, reprocessa lote. | Sim. É para ele que existe a metade da observabilidade e do versionamento. |
| **Fornecedor de IA** | Terceiro (modelo multimodal) | Classifica e extrai. Lento, caro, falível, substituível. | Sistema externo — a fronteira mais importante do desenho. |

Vale registrar quem **não** é ator: não há "administrador de tipos de documento"
(os tipos são código no MVP, ver [ADR-006](adr/ADR-006-prompts-versionados.md)) e
não há "auditor externo" (ninguém pediu, e inventar um traria requisito de
exportação e imutabilidade que não foi solicitado).

---

## 1.3 Fluxo principal

```
                    ┌──────────────────────────────────────────────┐
  Atendente         │              DOC Intelligence                │
  ou sistema        │                                              │
      │             │  ┌────────────┐                              │
      │  POST       │  │ 1. Receber │  valida tipo/tamanho         │
      ├────────────►│  │            │  calcula SHA-256 (streaming) │
      │             │  └─────┬──────┘                              │
      │  202 + id   │        │                                     │
      │◄────────────┤        ▼                                     │
      │             │  ┌────────────┐   já existe esse hash?       │
      │             │  │ 2. Dedupe  ├──── sim ──► devolve o        │
      │             │  └─────┬──────┘            documento         │
      │             │        │ não               existente, sem    │
      │             │        ▼                   nova chamada à IA │
      │             │  ┌──────────────────────────┐                │
      │             │  │ 3. Persistir (1 transação)│               │
      │             │  │  blob + documento + fila  │               │
      │             │  └─────┬────────────────────┘                │
      │             │        │                                     │
      │             │  ╌╌╌╌╌╌┼╌╌ fronteira assíncrona ╌╌╌╌╌╌╌╌     │
      │             │        ▼                                     │
      │             │  ┌────────────┐  claim com SKIP LOCKED       │
      │             │  │ 4. Worker  │                              │
      │             │  └─────┬──────┘                              │
      │             │        ▼                                     │
      │             │  ┌───────────────┐        ┌────────────────┐ │
      │             │  │ 5. Classificar├───────►│ Porta          │ │
      │             │  │ 6. Extrair    │        │ Extrator       ├─┼──► Fornecedor
      │             │  └─────┬─────────┘        │ (mock no MVP)  │ │    de IA
      │             │        │                  └────────────────┘ │
      │             │        ▼  valida schema, grava tentativa      │
      │             │  ┌──────────────────────────┐                │
      │             │  │ 7. Política de confiança │                │
      │             │  └─────┬──────────────┬─────┘                │
      │             │  alta  │              │ baixa / campo faltando│
      │             │        ▼              ▼                       │
      │             │  ┌──────────┐   ┌──────────────────────┐     │
      │             │  │PROCESSADO│   │AGUARDANDO_CONFERENCIA│     │
      │             │  └────┬─────┘   └──────────┬───────────┘     │
      │             │       │                    │ (fora do MVP)    │
      │  GET        │       ▼                    ▼                  │
      ├────────────►│  ┌─────────────────┐  ┌─────────────┐        │
      │  resultado  │  │ 8. Consulta     │  │ Conferência │        │
      │◄────────────┤  │    e listagem   │  │ humana      │        │
                    │  └─────────────────┘  └─────────────┘        │
                    └──────────────────────────────────────────────┘
```

O detalhe que define a arquitetura é a **linha tracejada**. Tudo antes dela
responde em milissegundos e é síncrono. Tudo depois leva de 5 a 40 segundos, pode
falhar, custa dinheiro e vai ser repetido. Misturar os dois lados em uma mesma
requisição HTTP é o erro que este desenho existe para evitar
([ADR-001](adr/ADR-001-processamento-assincrono.md)).

---

## 1.4 Casos de uso

| ID | Caso de uso | Ator | MVP? |
|---|---|---|---|
| **UC-01** | Enviar documento para processamento | Atendente / sistema | ✅ Sim |
| **UC-02** | Consultar o resultado de um documento | Sistema interno | ✅ Sim |
| **UC-03** | Listar documentos processados, com filtro por estado/tipo/período | Sistema interno | ✅ Sim |
| **UC-04** | Reprocessar um documento (novo prompt, nova versão de modelo, falha permanente) | Operador | ✅ Sim — é barato e é o que salva o dia quando o prompt muda |
| **UC-05** | Obter o arquivo original de um documento | Sistema interno | ⚠️ Sim, mínimo (stream autenticado) |
| **UC-06** | Reivindicar o próximo item da fila de conferência | Conferente | ❌ Projetado, não implementado |
| **UC-07** | Corrigir campos e aprovar um documento | Conferente | ❌ Projetado, não implementado |
| **UC-08** | Auditar o histórico de um documento (tentativas, versões, quem corrigiu) | Operador | ✅ Os **dados** existem no MVP; o endpoint dedicado, não |
| **UC-09** | Ingerir documentos direto do WhatsApp / e-mail | — | ❌ Fora (H3) |
| **UC-10** | Notificar sistema externo quando o processamento termina (webhook) | Sistema interno | ❌ Fora |

O UC-08 merece ênfase: a diferença entre um projeto de portfólio e um sistema que
alguém opera de verdade é conseguir responder *"por que este documento saiu com
esse CPF em março?"*. Os dados para isso ([07](07-modelo-de-dados.md)) são baratos
de gravar agora e impossíveis de reconstruir depois.

---

## 1.5 Fronteira do MVP

### Dentro

- Receber um documento (imagem ou PDF) por API HTTP autenticada.
- Validar o arquivo de verdade (magic bytes, tamanho, tipo).
- Deduplicar por hash exato **antes** de qualquer custo com IA.
- Persistir arquivo + registro + trabalho em fila, atomicamente.
- Processar de forma assíncrona por um worker, com timeout, retry com backoff e
  limite de tentativas.
- Classificar o tipo e extrair campos via uma **porta**, atendida por um mock
  configurável que sabe demorar, falhar e devolver baixa confiança.
- Aplicar a política de confiança e rotear para `PROCESSADO` ou
  `AGUARDANDO_CONFERENCIA`.
- Gerar o nome padronizado proposto, deterministicamente.
- Consultar um documento e listar documentos, com paginação estável.
- Reprocessar sob demanda.
- Registrar tentativas, versão de modelo, versão de prompt, custo e latência.
- Log estruturado com correlação, sem dado pessoal.

### Fora, e por quê

| Fora do MVP | Por quê | Quando entra |
|---|---|---|
| Interface de usuário | A fatia é `receber → processar → persistir → consultar`. UI é outra fatia inteira e não demonstra nada de arquitetura que a API já não demonstre. | Junto com a conferência humana. |
| Fila de conferência e correção | Ver [Q6](00-hipoteses-e-perguntas.md). É a **próxima** fatia, não esta. O estado e o modelo de dados já a comportam. | Etapa 10 do plano. |
| Ingestão WhatsApp/e-mail | Cada canal é uma integração própria (webhook da Meta, IMAP, anexos, spam, threading). Não muda a arquitetura do núcleo — todos viram clientes do mesmo `POST /documentos`. | Depois do MVP validado. |
| Provedor de IA real | O enunciado autoriza mock. Trocar mock por real é trocar um adaptador, e a suíte de contrato ([15](15-fatia-vertical.md)) garante que o real terá que se comportar igual. | Quando houver decisão sobre [ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md). |
| Deduplicação perceptual | Ver [09](09-idempotencia-e-duplicidade.md). Não sabemos ainda se o caso predominante é reencaminhar o mesmo arquivo ou refotografar. Investir antes de medir é chute. | Depois de medir. |
| Webhooks | Exigem entrega garantida, retry, assinatura e endpoint do consumidor. Polling resolve o problema hoje com 5% do código. | Quando um consumidor reclamar do polling. |
| Multi-tenant | H4. Ninguém pediu. | Se surgir um segundo escritório — e aí é migração de índice único, não redesenho. |
| Circuit breaker, métricas Prometheus, tracing distribuído | Um serviço com dois processos não tem sistema distribuído o bastante para justificá-los. Log estruturado + tabela de tentativas cobrem a investigação. | Em produção, com mais de um serviço. |
