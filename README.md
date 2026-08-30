# DOC Intelligence

Serviço de inteligência documental para um escritório que recebe documentos de
clientes por WhatsApp, e-mail e atendimento presencial.

**Estado atual do repositório: especificação. Nenhuma linha de código de produção
foi escrita ainda — por decisão, não por falta de tempo.** A implementação só
começa depois que a arquitetura, o escopo e a fatia vertical descritos aqui
forem aprovados.

---

## O que este projeto é (e o que não é)

O problema não é "classificar documentos com IA". É **reduzir o tempo humano por
documento** de 4 minutos para o tempo de conferir uma proposta pronta, sem perder
a capacidade de auditar como cada dado apareceu.

O sistema **não elimina o humano**. Ele muda o trabalho humano de *digitar tudo*
para *conferir o que a máquina propôs*, e só nos casos em que a máquina não teve
confiança suficiente. Toda a arquitetura decorre disso.

Este repositório entrega:

1. especificação do sistema;
2. arquitetura;
3. decisões arquiteturais (ADRs);
4. registro dos trade-offs;
5. riscos conhecidos;
6. uma fatia vertical implementada (`receber → processar → persistir → consultar`).

Os itens 1 a 5 estão em `docs/`. O item 6 está especificado em
[`docs/15-fatia-vertical.md`](docs/15-fatia-vertical.md) e ainda não foi
implementado.

---

## Como ler este repositório

Ordem sugerida para quem está avaliando:

| # | Documento | Por que ler |
|---|---|---|
| 00 | [Hipóteses e perguntas abertas](docs/00-hipoteses-e-perguntas.md) | **Comece aqui.** Tudo que o enunciado não disse e eu tive que assumir, marcado como hipótese. |
| 01 | [Entendimento do problema](docs/01-entendimento-do-problema.md) | Atores, fluxo, casos de uso, fronteira do MVP. |
| 02 | [Requisitos funcionais](docs/02-requisitos-funcionais.md) | MVP × evolução futura. |
| 03 | [Requisitos não funcionais](docs/03-requisitos-nao-funcionais.md) | Com números, não adjetivos. |
| 04 | [Riscos e fatos do ambiente](docs/04-riscos-e-fatos-do-ambiente.md) | Cada fato do enunciado → tratamento → MVP ou risco registrado. |
| 05 | [Arquitetura](docs/05-arquitetura.md) | Componentes, fronteiras, fluxo de dados, stack e por quê. |
| 06 | [API](docs/06-api.md) | Contrato dos endpoints da fatia vertical. |
| 07 | [Modelo de dados](docs/07-modelo-de-dados.md) | Entidades, índices, auditoria, versionamento. |
| 08 | [Processamento de IA](docs/08-processamento-ia.md) | A porta que isola o fornecedor; timeout, retry, custo, versionamento. |
| 09 | [Idempotência e duplicidade](docs/09-idempotencia-e-duplicidade.md) | Como não pagar duas vezes pelo mesmo documento. |
| 10 | [Concorrência](docs/10-concorrencia.md) | Workers e a fila de conferência com duas pessoas. |
| 11 | [Observabilidade](docs/11-observabilidade.md) | O que é preciso registrar para investigar um caso. |
| 12 | [Segurança e privacidade](docs/12-seguranca-e-privacidade.md) | MVP × produção, sem inventar requisito legal. |
| 13 | [Escalabilidade](docs/13-escalabilidade.md) | O pico real, o cenário ×10 e o primeiro gargalo. |
| 14 | [ADRs](docs/adr/README.md) | 16 decisões, com alternativas e trade-offs. |
| 15 | [Fatia vertical](docs/15-fatia-vertical.md) | Exatamente o que será implementado e os critérios de aceite. |
| 16 | [Plano de implementação](docs/16-plano-de-implementacao.md) | Etapas pequenas e verificáveis. |
| — | [**Registro do uso de IA**](docs/registro-de-ia/README.md) | Prompts na íntegra e em ordem, instrução do agente, e o relato de onde o agente errou. |

As instruções que dirigem o agente estão em [`AGENTS.md`](AGENTS.md), na raiz.

---

## As decisões que mais importam

Se você só tiver cinco minutos, são estas:

1. **Processamento assíncrono.** A chamada ao modelo leva de 5 a 40 s. Um HTTP
   síncrono nesse cenário é um sistema que cai no primeiro pico.
   ([ADR-001](docs/adr/ADR-001-processamento-assincrono.md))
2. **PostgreSQL é também a fila** (`FOR UPDATE SKIP LOCKED`). 150–800 documentos
   por dia não justificam Redis nem SQS, e a transação única entre "gravar o
   documento" e "enfileirar o trabalho" elimina uma classe inteira de bugs.
   ([ADR-002](docs/adr/ADR-002-postgres-como-fila.md))
3. **O fornecedor de IA vive atrás de uma porta.** A aplicação conhece
   `ExtratorDeDocumento`, não a Anthropic nem a OpenAI. O MVP roda com um mock
   configurável que sabe falhar, demorar e devolver baixa confiança.
   ([ADR-004](docs/adr/ADR-004-porta-extrator.md))
4. **O nome padronizado é gerado por regra determinística no domínio**, não pelo
   modelo. O modelo devolve campos; quem monta o nome é código testável.
   ([ADR-009](docs/adr/ADR-009-nome-deterministico.md))
5. **Extrações são imutáveis.** Correção humana não sobrescreve: cria uma nova
   versão. O que a IA disse e o que a pessoa corrigiu coexistem para sempre.
   ([ADR-008](docs/adr/ADR-008-extracoes-imutaveis.md))

E a decisão mais cara do projeto, que é contratual e não técnica: **enviar RG,
contracheque e laudo médico para um terceiro** tem consequências que nenhum
código resolve. Está em [ADR-015](docs/adr/ADR-015-dados-sensiveis-terceiro.md).

---

## O que deliberadamente NÃO será feito

Consolidado em [ADR-014](docs/adr/ADR-014-fora-de-escopo.md). Resumo:

- ingestão real de WhatsApp e e-mail (o MVP recebe por API HTTP);
- interface de usuário;
- detecção de duplicata "quase igual" (foto tirada duas vezes);
- OCR próprio / pré-processamento de imagem (deskew, crop);
- webhooks e notificações;
- circuit breaker e métricas Prometheus;
- multi-tenant;
- criptografia de coluna e política de retenção/expurgo.

Cada item tem justificativa e o gatilho que faria valer a pena implementá-lo.

---

## Convenções

- Documentação em português; identificadores de código em português no domínio
  (`documento`, `extracao`, `conferencia`) e em inglês onde é convenção técnica
  (`repository`, `port`, `handler`). Justificativa em `docs/05-arquitetura.md`.
- Hipóteses são numeradas `H1..Hn` e sempre referenciadas como tal.
- Divergências entre esta especificação e a implementação devem virar uma entrada
  em `docs/DIVERGENCIAS.md` — nunca uma edição silenciosa da especificação.
