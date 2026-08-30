# DOC Intelligence

Serviço de inteligência documental para um escritório que recebe documentos de
clientes por WhatsApp, e-mail e atendimento presencial.

**Trilha A (back-end).** Este repositório contém o projeto do sistema e uma
fatia vertical implementada: `receber → processar → gravar → consultar`.

---

## Como rodar

Requisitos: Docker e Node ≥ 22 (a versão usada está em `.nvmrc`).

```bash
npm install
cp .env.example .env
docker compose up -d          # PostgreSQL 16 na porta 5433
npm run db:deploy             # aplica as migrações
npm run dev:api               # API em http://localhost:3000
```

Em outro terminal:

```bash
npm run start:worker          # ou: npx tsx src/worker/principal.ts
```

O worker é um processo separado de propósito ([ADR-001](docs/adr/ADR-001-processamento-assincrono.md)).
Escalar é rodar mais processos dele — quem arbitra quem pega qual tarefa é o
banco, não uma coordenação externa.

### Exercitando a fatia

A chave de API padrão do `.env.example` é `troque-esta-chave-local`.

```bash
CHAVE=troque-esta-chave-local

# 1. Receber
curl -s -X POST http://localhost:3000/v1/documentos \
  -H "Authorization: Bearer $CHAVE" \
  -F "canal=whatsapp" \
  -F "arquivo=@caminho/para/um.jpg"

# 2. Consultar (com o id devolvido acima)
curl -s http://localhost:3000/v1/documentos/<id> -H "Authorization: Bearer $CHAVE"

# 3. Listar
curl -s "http://localhost:3000/v1/documentos?limite=10" -H "Authorization: Bearer $CHAVE"
```

Com o worker rodando, o documento sai de `RECEBIDO` e volta classificado, com
campos, confiança por campo, nome padronizado proposto e a procedência completa
(modelo, prompt, versão, custo) gravada.

### Cenários do dublê de IA

O MVP roda com um dublê, autorizado pelo enunciado. Ele **não** é trivial: sabe
demorar, estourar o prazo, falhar de cada jeito que o fornecedor real falha e
devolver baixa confiança. Troque `CENARIO_DO_MOCK` no `.env`:

| Cenário | O que exercita |
|---|---|
| `sucesso-rapido` | caminho feliz |
| `sucesso-lento` | latência de 5 a 40 s do fato (a) |
| `baixa-confianca` | roteamento para conferência humana |
| `falha-transitoria` | retry que se recupera na terceira tentativa |
| `falha-permanente` | esgotar tentativas e terminar em `FALHA_PERMANENTE` |
| `timeout` | cancelamento real da chamada |
| `schema-invalido` | resposta 200 com JSON fora do contrato |
| `recusa` | fornecedor recusa analisar; vai para conferência sem retry |

### Testes

```bash
npm test                # 147 unitários — sem rede, sem banco, ~0,6 s
npm run test:integracao # 93 contra PostgreSQL real (exige o compose no ar)
npm run verificar       # lint + tipos + as duas suítes
```

---

## O que escolhi testar, e por quê

Testei **as propriedades que a documentação afirma e que seriam caras de
descobrir quebradas em produção**, e não a cobertura de linhas.

O domínio tem teste exaustivo porque é onde mora a regra que mais muda e onde o
teste é mais barato — 147 testes rodam em menos de um segundo, sem
infraestrutura. Ali estão a política de confiança (incluindo a precedência entre
motivos), o gerador de nome (acentos, campo ausente, nome reservado do Windows,
travessia de diretório) e a máquina de estados.

Fora do domínio, priorizei quatro afirmações que só um teste contra
infraestrutura real consegue sustentar:

- **A deduplicação não gasta dinheiro** — cinco envios simultâneos do mesmo
  conteúdo produzem um documento, uma tarefa e cinco recebimentos, com o
  contador do dublê provando que o fornecedor foi chamado uma vez só.
- **Dois workers nunca processam a mesma tarefa** — quatro workers, cem
  tarefas, cem entregas distintas. É a propriedade que `FOR UPDATE SKIP LOCKED`
  compra, e nenhum dublê em memória a demonstra.
- **A paginação é estável sob inserção concorrente** — o teste insere um
  documento novo a cada página percorrida e ainda assim vê os originais, sem
  pular nem repetir. É a razão de existir keyset em vez de `offset`.
- **Nenhum dado pessoal vai para o log** — valores-sentinela atravessam o fluxo
  completo e o log inteiro é varrido no fim.

Sobre este último: verifiquei que ele **falha de verdade**. Injetei um vazamento
proposital no código, confirmei que o teste reprovou e reverti. Um teste de
vazamento que nunca falhou não prova nada.

Fiz o mesmo com a regra de fronteira entre camadas: criei um arquivo importando
`node:fs` e chamando `Date.now()` dentro de `domain/`, e confirmei que o lint
recusa os dois apontando o ADR.

**O que deliberadamente não testei:** carga (o volume é pequeno e o dublê não
representa a latência real), mutação, e contrato de consumidor (não há consumidor
real ainda).

---

## Como trocar o dublê pelo fornecedor real

Escreva um adaptador de [`ExtratorDeDocumento`](src/ports/extrator-de-documento.ts)
e troque uma linha em [`montar.ts`](src/composition/montar.ts). Domínio,
aplicação, API e banco não mudam.

A garantia não é retórica: existe uma **suíte de contrato**
([`extrator-de-documento.contrato.ts`](src/ports/extrator-de-documento.contrato.ts))
que roda contra qualquer implementação da porta e verifica timeout com
cancelamento real, categorização de erros, metadados de procedência e
determinismo. O adaptador real passa por ela sem uma linha nova.

O limite dessa promessa está escrito em
[ADR-004](docs/adr/ADR-004-porta-extrator.md): prompts são afinados por modelo,
então trocar de fornecedor exige **reafinar e revalidar os prompts**. A porta
transforma "reescrever a aplicação" em "reescrever um adaptador e revalidar os
prompts" — o que é uma redução enorme, não uma eliminação.

---

## Como ler este repositório

Ordem sugerida para quem está avaliando:

| # | Documento | Por que ler |
|---|---|---|
| 00 | [Hipóteses e perguntas abertas](docs/00-hipoteses-e-perguntas.md) | **Comece aqui.** O que o enunciado não disse e eu tive que assumir, e onde eu discordo dele. |
| 01 | [Entendimento do problema](docs/01-entendimento-do-problema.md) | Atores, fluxo, casos de uso, fronteira do MVP. |
| 02 | [Requisitos funcionais](docs/02-requisitos-funcionais.md) | MVP × evolução futura. |
| 03 | [Requisitos não funcionais](docs/03-requisitos-nao-funcionais.md) | Com números, não adjetivos. |
| 04 | [Riscos e fatos do ambiente](docs/04-riscos-e-fatos-do-ambiente.md) | Cada fato do enunciado → tratamento → MVP ou risco registrado. |
| 05 | [Arquitetura](docs/05-arquitetura.md) | Componentes, fronteiras, fluxo de dados, stack e por quê. |
| 06 | [API](docs/06-api.md) | Contrato dos endpoints. |
| 07 | [Modelo de dados](docs/07-modelo-de-dados.md) | Entidades, índices, auditoria, versionamento. |
| 08 | [Processamento de IA](docs/08-processamento-ia.md) | Timeout, retry, custo, versionamento de prompt e modelo. |
| 09 | [Idempotência e duplicidade](docs/09-idempotencia-e-duplicidade.md) | Como não pagar duas vezes pelo mesmo documento. |
| 10 | [Concorrência](docs/10-concorrencia.md) | Workers e a fila de conferência com duas pessoas. |
| 11 | [Observabilidade](docs/11-observabilidade.md) | O que registrar para conseguir investigar um caso. |
| 12 | [Segurança e privacidade](docs/12-seguranca-e-privacidade.md) | MVP × produção, sem inventar requisito legal. |
| 13 | [Escalabilidade](docs/13-escalabilidade.md) | O pico real, o cenário ×10 e o primeiro gargalo. |
| 14 | [ADRs](docs/adr/README.md) | 16 decisões, com alternativas e trade-offs. |
| 15 | [Fatia vertical](docs/15-fatia-vertical.md) | O que foi implementado e os critérios de aceite. |
| 16 | [Plano de implementação](docs/16-plano-de-implementacao.md) | As etapas, na ordem em que foram executadas. |
| — | [**Divergências**](docs/DIVERGENCIAS.md) | Onde a implementação divergiu da especificação, e por quê. |
| — | [**Registro do uso de IA**](docs/registro-de-ia/README.md) | Prompts na íntegra, instrução do agente, e onde o agente errou. |

As instruções que dirigem o agente estão em [`AGENTS.md`](AGENTS.md).

---

## As decisões que mais importam

1. **Processamento assíncrono.** A chamada ao modelo leva de 5 a 40 s, e o
   desenho em duas etapas pode somar 80. Timeout de proxy é 30 s: uma resposta
   síncrona aqui não é lenta, é uma resposta que não chega.
   ([ADR-001](docs/adr/ADR-001-processamento-assincrono.md))
2. **PostgreSQL é também a fila.** Não por volume — por atomicidade: criar o
   documento e enfileirar o trabalho precisam ser a mesma transação. Com fila
   externa seria preciso um *outbox*, que é uma tabela de fila no Postgres.
   ([ADR-002](docs/adr/ADR-002-postgres-como-fila.md))
3. **O fornecedor de IA vive atrás de uma porta**, com suíte de contrato.
   ([ADR-004](docs/adr/ADR-004-porta-extrator.md))
4. **O nome padronizado é função pura do domínio**, não vem do modelo. O padrão
   real do escritório é desconhecido (H1), e assim mudá-lo é trocar uma
   constante e reprocessar — sem tocar em prompt e sem custo.
   ([ADR-009](docs/adr/ADR-009-nome-deterministico.md))
5. **Extrações são imutáveis.** Correção humana cria versão nova. É o que torna
   respondível a pergunta que define o sucesso do produto: quantos documentos
   auto-aprovados um humano depois corrigiu.
   ([ADR-008](docs/adr/ADR-008-extracoes-imutaveis.md))

E a decisão mais cara do projeto, que é contratual e não técnica: **enviar RG,
contracheque e laudo médico para um terceiro**.
[ADR-015](docs/adr/ADR-015-dados-sensiveis-terceiro.md) registra as condições e
diz o que precisa ser verdade para ela se sustentar — duas delas dependem de
alguém fora da engenharia.

---

## O que NÃO foi feito

Consolidado em [ADR-014](docs/adr/ADR-014-fora-de-escopo.md), com o gatilho que
faria cada item valer a pena. Resumo:

- **fila de conferência humana** — projetada por completo, incluindo a
  estratégia de concorrência entre os dois conferentes, mas sem implementação:
  uma API de conferência sem tela seria funcionalidade pela metade
  ([ADR-010](docs/adr/ADR-010-fila-conferencia-reserva.md));
- ingestão real de WhatsApp e e-mail (todos os canais viram clientes do mesmo
  `POST /documentos`);
- interface de usuário;
- adaptador do fornecedor de IA real;
- detecção de duplicata "quase igual" (foto tirada duas vezes) — e a razão de
  não ser óbvio que valha a pena está em [09](docs/09-idempotencia-e-duplicidade.md);
- circuit breaker, métricas Prometheus, tracing;
- criptografia de coluna, retenção e expurgo;
- multi-tenant.

Duas lacunas do MVP que eu destacaria a quem for operar isto: **não há registro
permanente de quem acessou cada documento** (existe o evento de auditoria, falta
o controle formal — P4 em [12](docs/12-seguranca-e-privacidade.md)), e **a
confiança do modelo não é calibrada**, o que torna a amostragem de auditoria
(RF-E4) a evolução mais urgente da lista.
