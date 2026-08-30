# Instruções do agente — DOC Intelligence

Este arquivo dirige qualquer agente de IA que trabalhe neste repositório. Ele é
versionado de propósito: faz parte da entrega, e mudanças nele passam pelo mesmo
escrutínio que mudanças em código.

---

## 1. A regra que governa todas as outras

**A especificação em `docs/` foi escrita antes do código e manda no código.**

Ao implementar, você não decide arquitetura — ela já foi decidida, com
alternativas registradas em `docs/adr/`. Se a implementação precisar divergir da
especificação:

1. **não** altere silenciosamente o documento para "ficar batendo";
2. registre a divergência em `docs/DIVERGENCIAS.md`, no formato que está lá;
3. se a divergência muda uma decisão, crie um **ADR sucessor** e marque o
   anterior como `Substituída`. ADR nunca é editado para mudar de opinião.

Antes de escrever qualquer arquivo, leia o documento da área correspondente.
Índice em [`README.md`](README.md).

## 2. Estado atual

Especificação completa; implementação seguindo o plano de
[`docs/16-plano-de-implementacao.md`](docs/16-plano-de-implementacao.md), etapa
por etapa. Cada etapa termina com algo verificável — teste que passa, comando que
roda, resposta HTTP observável. **Etapa sem teste não está concluída.**

## 3. Camadas e regras de dependência

Dependências apontam **para dentro**. Verificado por lint no CI, não por
disciplina.

```
interfaces/http ─┐
                 ├─► application ─► ports ─► domain
infrastructure ──┘                             ▲
                                    (domain não importa de ninguém)
```

| Camada | Pode importar | **Nunca** pode |
|---|---|---|
| `domain` | nada | I/O, ORM, HTTP, SDK, `Date.now()`, `Math.random()` |
| `ports` | `domain` | implementações |
| `application` | `domain`, `ports` | adaptadores concretos, SQL, HTTP |
| `infrastructure` | tudo | conter regra de negócio |
| `interfaces/http` | `application`, `domain` | falar com banco ou fornecedor direto |

**Onde mora cada coisa:** regra que continua verdadeira sem banco e sem IA →
`domain`. Orquestração de passos e transação → `application`. Tradução do mundo
externo → `infrastructure`. Tradução de HTTP → `interfaces/http`.

**Só existe porta nova se houver duas implementações previstas** (uma já no MVP)
**ou** se a dependência tornar o teste do domínio impossível. Ver
[ADR-003](docs/adr/ADR-003-hexagonal-parcial.md). Não crie interface para
serviço com uma implementação só.

## 4. Invariantes que não se negociam

Cada um tem um ADR ou requisito atrás. Quebrar qualquer um destes é um bug,
mesmo que os testes passem:

1. **Nenhum dado pessoal em log.** Nem valor extraído, nem conteúdo, nem
   `nome_original` (contém nome de pessoa). Logue ids, tipos, contagens,
   confianças, **nomes** de campo — nunca valores. Há teste de sentinela (CA11).
2. **Unicidade é do banco.** Deduplicação por violação de índice único, jamais
   por `SELECT` antes de `INSERT` — isso tem corrida.
3. **Extração é imutável.** Nunca `UPDATE` em `campos`; nova linha, nova versão,
   uma `vigente` garantida por índice único parcial.
   ([ADR-008](docs/adr/ADR-008-extracoes-imutaveis.md))
4. **O nome padronizado é função pura do domínio**, nunca vem do modelo.
   ([ADR-009](docs/adr/ADR-009-nome-deterministico.md))
5. **Retry só para erro transitório**, máximo 3, com jitter. Nunca retry em
   `REQUISICAO_INVALIDA` ou `RECUSA_DE_CONTEUDO`.
   ([ADR-016](docs/adr/ADR-016-retry-e-erros.md))
6. **A tentativa é gravada antes da chamada ao fornecedor**, não depois. Um
   processo que morre no meio precisa deixar evidência de que gastou dinheiro.
7. **Nada do SDK do fornecedor atravessa a porta `ExtratorDeDocumento`.** Nem
   tipo, nem erro, nem constante. ([ADR-004](docs/adr/ADR-004-porta-extrator.md))
8. **Tipo de arquivo por magic bytes**, nunca por extensão ou `Content-Type`.
9. **Dinheiro em inteiro** (micro-unidades). Nunca `float`.
10. **Nenhum dado real de pessoa** no repositório, em teste ou em fixture. Tudo
    fictício e obviamente fictício.

## 5. Convenções

- **Idioma:** domínio em português (`Documento`, `Extracao`,
  `AGUARDANDO_CONFERENCIA`), infraestrutura em inglês (`repository`, `adapter`,
  `port`). Os termos do domínio são os termos que o escritório usa; traduzi-los
  criaria um dicionário mental permanente.
- **Erros de API:** formato único `{ erro: { codigo, mensagem, correlationId } }`,
  com `codigo` estável e catalogado em [`docs/06-api.md`](docs/06-api.md).
- **Datas:** ISO-8601 UTC. **Campos JSON:** `camelCase`. **Colunas:**
  `snake_case`.
- **Commits:** pequenos, na fronteira de uma etapa, mensagem em português,
  referenciando o requisito (`RF-M3`) ou o critério de aceite (`CA2`) que
  atendem. Isso é o que liga a especificação ao histórico.

## 6. Testes

- Domínio: unitário, exaustivo, sem I/O. É onde mora a regra que mais muda.
- Aplicação: com adaptadores em memória.
- Integração: Postgres real via Testcontainers.
- **Contrato da porta:** uma suíte que roda contra *qualquer* implementação de
  `ExtratorDeDocumento` — hoje o mock, amanhã o real, sem uma linha nova.
- A suíte roda **sem rede e sem credencial**.

Os 17 critérios de aceite estão em
[`docs/15-fatia-vertical.md`](docs/15-fatia-vertical.md). Os que mais importam:
CA2 (dedupe não chama o fornecedor), CA10 (concorrência de workers), CA11 (sem
vazamento em log), CA14 (reentrega não cobra duas vezes).

## 7. Ambiente

- `git` e `node` rodam **pelo WSL**, não pelo Bash do Windows.
- O caminho do projeto no WSL é `/home/jonathan/projetos/doc-intelligence`.
- Heredoc e `$var` podem se perder ao passar comandos inline pela ponte
  WSL/Windows. Para escrever arquivo, use a ferramenta de escrita; para script,
  crie o arquivo e execute-o.

## 8. O que não fazer

- Não implemente funcionalidade que está em
  [ADR-014](docs/adr/ADR-014-fora-de-escopo.md) como fora de escopo — nem "de
  brinde", nem "já que é rápido". O escopo protegido é o que permite entregar.
- Não adicione dependência sem justificar no PR o que ela resolve que o que já
  existe não resolve.
- Não invente requisito legal. Nomear o regime aplicável é análise; afirmar
  obrigação específica sem base é criar falsa conformidade.
  ([ADR-015](docs/adr/ADR-015-dados-sensiveis-terceiro.md))
- Não marque hipótese como fato. As hipóteses vivem em
  [`docs/00-hipoteses-e-perguntas.md`](docs/00-hipoteses-e-perguntas.md),
  numeradas, e são citadas pelo número.
- Não relate como pronto o que não foi verificado. Se o teste falhou, diga que
  falhou e mostre a saída.
