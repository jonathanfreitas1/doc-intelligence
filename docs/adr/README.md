# 14 — Decisões arquiteturais (ADRs)

Cada ADR tem: contexto, decisão, alternativas consideradas, alternativa escolhida,
justificativa e trade-offs. Nenhuma decisão aqui é "óbvia" — se fosse, não
precisaria de registro.

**Status possíveis:** `Aceita` · `Proposta` (aguarda aprovação) · `Substituída` ·
`Revertida`.

Uma decisão nunca é editada em silêncio: quando muda, cria-se um ADR novo que
substitui o anterior, e o anterior fica com status `Substituída` apontando para o
sucessor. O histórico das decisões é tão importante quanto a decisão atual.

| # | Decisão | Status | Peso |
|---|---|---|---|
| [001](ADR-001-processamento-assincrono.md) | Processamento assíncrono com fila, em vez de resposta síncrona | Aceita | 🔴 estrutural |
| [002](ADR-002-postgres-como-fila.md) | PostgreSQL também como fila (`SKIP LOCKED`), sem Redis nem SQS | Aceita | 🟠 alta |
| [003](ADR-003-hexagonal-parcial.md) | Hexagonal **parcial**: portas só onde a variabilidade é comprovada | Aceita | 🟠 alta |
| [004](ADR-004-porta-extrator.md) | Fornecedor de IA atrás da porta `ExtratorDeDocumento`; mock no MVP | Aceita | 🔴 estrutural |
| [005](ADR-005-duas-etapas.md) | Classificação e extração em duas etapas, com prompt por tipo | Aceita | 🟡 média |
| [006](ADR-006-prompts-versionados.md) | Prompts versionados em arquivos no repositório, não em banco | Aceita | 🟡 média |
| [007](ADR-007-deduplicacao-hash.md) | Deduplicação por SHA-256 exato; perceptual fora de escopo | Aceita | 🟠 alta |
| [008](ADR-008-extracoes-imutaveis.md) | Extrações imutáveis e versionadas, nunca sobrescritas | Aceita | 🟠 alta |
| [009](ADR-009-nome-deterministico.md) | Nome padronizado gerado por regra no domínio, não pelo modelo | Aceita | 🟡 média |
| [010](ADR-010-fila-conferencia-reserva.md) | Fila de conferência por reserva, sem escolha livre de item | Proposta | 🟡 média |
| [011](ADR-011-armazenamento-blobs.md) | Blobs em filesystem no MVP, atrás de porta; S3 em produção | Aceita | 🟢 baixa |
| [012](ADR-012-autenticacao.md) | Chave de API no MVP; OIDC quando houver pessoas | Aceita | 🟢 baixa |
| [013](ADR-013-stack.md) | TypeScript + Fastify + Prisma + PostgreSQL | Aceita | 🟡 média |
| [014](ADR-014-fora-de-escopo.md) | **O que não será implementado, e por quê** | Aceita | 🔴 estrutural |
| [015](ADR-015-dados-sensiveis-terceiro.md) | Enviar dado pessoal sensível a fornecedor terceiro | **Proposta — precisa de dono** | 🔴 estrutural |
| [016](ADR-016-retry-e-erros.md) | Retry só para erro transitório, limite de 3, sem circuit breaker | Aceita | 🟡 média |

---

## As três que mais mudariam o sistema se fossem revertidas

**ADR-001** — sem assíncrono, não há fila, não há retry, não há worker, não há
lease. Metade dos outros ADRs deixa de existir. É a decisão-raiz.

**ADR-004** — sem a porta, o mock do MVP seria um `if` espalhado pelo código e a
troca de fornecedor seria uma reescrita. É a decisão que o enunciado pede
explicitamente.

**ADR-014** — é a decisão sobre o que **não** fazer, e é a que mais protege o
projeto. Um MVP definido só pelo que inclui cresce até não caber.

---

## ADR-015 precisa de um dono antes da implementação

É a única decisão desta lista que engenharia não pode tomar sozinha, e a única com
status `Proposta` por falta de autoridade, não por falta de análise.
