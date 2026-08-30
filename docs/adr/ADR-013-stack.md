# ADR-013 — TypeScript + Fastify + Prisma + PostgreSQL

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟡 média

## Contexto

O enunciado é explícito: *"não escolha uma tecnologia apenas por preferência
pessoal. Justifique cada decisão."*

Então o critério precisa ser declarado **antes** da escolha, em ordem de peso:

1. atende os requisitos técnicos (streaming, concorrência, `SKIP LOCKED`,
   validação de esquema);
2. minimiza partes móveis;
3. um avaliador roda em menos de 5 minutos (RNF-62) e a suíte roda sem rede
   (RNF-63);
4. velocidade de entrega da equipe que vai construir.

O critério 4 é legítimo e frequentemente omitido por parecer pouco nobre: em um
projeto com prazo, o tempo economizado por familiaridade **foi para a
especificação** — que é justamente o que está sendo avaliado. O que não é legítimo
é usá-lo quando os critérios 1 a 3 apontam para outro lado.

## Decisão

Node 22 + TypeScript · Fastify · PostgreSQL 16 · Prisma · Zod · Pino · Vitest +
Testcontainers · Docker Compose.

## Alternativas consideradas

### Linguagem

| Opção | A favor | Contra |
|---|---|---|
| **TypeScript** ✅ | Tipagem estrutural boa para domínio; Zod unifica validação e tipo; ecossistema HTTP maduro | Ecossistema de documentos (OCR, PDF) mais fraco que o de Python |
| Python + FastAPI | Melhor ecossistema para documentos e IA; Pydantic é excelente | A vantagem é em OCR e pré-processamento — **que não estão no MVP** (RF-E12). Sem isso, o desempate cai no critério 4 |
| Go | Concorrência e desempenho superiores | O trabalho é I/O-bound esperando um fornecedor: a vantagem não se realiza. Mais verboso para modelar domínio |

**Decisivo:** os critérios 1 a 3 não separam as três. A vantagem real de Python
(bibliotecas de documento) é sobre funcionalidades explicitamente fora do MVP.
Empatados os critérios objetivos, o critério 4 decide — declaradamente.

### Framework HTTP

- **Express:** minimalista demais; validação e tipagem viram artesanato.
- **NestJS:** traz DI e módulos, mas impõe estrutura própria que **competiria com
  a arquitetura em camadas** ([ADR-003](ADR-003-hexagonal-parcial.md)) e obriga
  quem for ler o código a aprender o framework antes de ler a arquitetura.
- **Fastify ✅:** validação por esquema nativa; hooks para autenticação e
  correlação; e — decisivo — **multipart com limite de tamanho aplicado durante o
  streaming**, antes de consumir o corpo (RNF-19). Isso é requisito de segurança,
  não conforto.

### Banco

- **SQLite:** não tem `SKIP LOCKED` e serializa escritas. Elimina a fila
  ([ADR-002](ADR-002-postgres-como-fila.md)). Descartado por requisito.
- **MySQL:** tem `SKIP LOCKED` desde a 8.0, mas JSON e índice parcial são
  inferiores.
- **MongoDB:** não dá a transação do passo 6 do recebimento
  ([05](../05-arquitetura.md)) nem os índices únicos parciais dos quais o desenho
  depende.
- **PostgreSQL ✅:** `SKIP LOCKED`, JSONB, índice parcial e único, transação real.

### Acesso a dados

- **Prisma ✅:** migrações maduras, tipagem forte, boa experiência.
  ⚠️ **Custo assumido e nomeado:** Prisma não expressa `FOR UPDATE SKIP LOCKED`, e
  o claim da fila vai em SQL cru (`$queryRaw`). É uma verruga, e ela fica isolada
  em um adaptador.
- **Drizzle:** melhor exatamente nesse ponto (SQL-first) e pior em ferramenta de
  migração. A escolha é apertada; Prisma vence pelas migrações, que este projeto
  vai exercitar mais.
- **Kysely / SQL puro:** máximo controle, mais código repetitivo e nenhuma
  migração pronta.

### Complementos

- **Zod ✅:** uma definição valida entrada HTTP, valida resposta do fornecedor e
  deriva o tipo TypeScript. Menos lugares onde a verdade pode divergir.
- **Pino ✅:** JSON estruturado com redação de campos — requisito de privacidade
  (RNF-24), não conforto.
- **Vitest + Testcontainers ✅:** integração contra Postgres real, isolada por
  execução. Banco de teste compartilhado gera intermitência, e uma suíte
  intermitente perde credibilidade — e uma suíte sem credibilidade é pior que
  nenhuma.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Node é mais fraco para processamento de imagem/PDF | Fora do MVP. Se RF-E12 entrar, `sharp` cobre o básico; se ficar pesado, é caso para um serviço separado |
| Prisma exige SQL cru para o claim | Isolado em um adaptador, com teste |
| Fastify é menos conhecido que Express | API muito próxima; documentação boa |
| Testcontainers exige Docker | Já é requisito para rodar o projeto |
| O critério 4 pode ser lido como preferência | Por isso está declarado como **desempate**, aplicado só depois que os critérios objetivos empataram |
