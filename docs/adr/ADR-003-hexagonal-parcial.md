# ADR-003 — Arquitetura hexagonal parcial

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟠 alta

## Contexto

O enunciado exige separação de responsabilidades e desacoplamento do fornecedor de
IA — e, ao mesmo tempo, **pede explicitamente para evitar overengineering**. Essas
duas instruções puxam em direções opostas se "hexagonal" for aplicado como
cerimônia em vez de como ferramenta.

Aplicar portas e adaptadores a *tudo* produz um sistema onde ler uma regra de
negócio exige atravessar quatro arquivos e três interfaces de uma implementação
só. Não aplicar a *nada* produz um sistema em que o SDK do fornecedor aparece na
rota HTTP.

## Decisão

Camadas: `domain` → `ports` → `application` → `infrastructure` / `interfaces`,
com dependências apontando **para dentro**.

**Portas apenas nos quatro pontos de variabilidade comprovada:**

| Porta | Evidência da variabilidade |
|---|---|
| `ExtratorDeDocumento` | O enunciado diz que o modelo será substituído e autoriza mock no MVP |
| `ArmazenamentoDeArquivos` | Filesystem no MVP, S3 em produção ([ADR-011](ADR-011-armazenamento-blobs.md)) |
| `FilaDeTrabalho` | Postgres agora, possivelmente outra coisa depois ([ADR-002](ADR-002-postgres-como-fila.md)) |
| `DocumentoRepositorio` | Necessária para testar a aplicação sem banco |

Mais duas pequenas, por testabilidade: `Relogio` e `Registrador`.

**Fora disso, código direto.** Sem interface para validador, sem fábrica para
serviço com uma implementação, sem injeção de dependência por container.

A fronteira é **verificada por lint de dependência no CI** (RNF-61), não confiada
à disciplina.

## Alternativas consideradas

**A. Camadas técnicas** (`controllers/`, `services/`, `models/`).
*A favor:* familiar, todo mundo sabe navegar.
*Contra:* `services/` vira depósito. A regra de negócio se espalha entre
controller e model. E, decisivo: **não há lugar natural para a porta do
fornecedor de IA** — ele acaba importado direto no service, que é exatamente o
acoplamento que o enunciado proíbe.

**B. Hexagonal completo,** com porta para cada dependência e container de DI.
*A favor:* uniforme, testável em qualquer ponto.
*Contra:* dez interfaces com uma implementação cada. Custo de leitura permanente
para flexibilidade que nunca é exercida. É o overengineering que o enunciado
manda evitar.

**C. Hexagonal parcial.** ✅

**D. Vertical slices** (uma pasta por caso de uso, cada uma autossuficiente).
*A favor:* excelente para sistemas com muitos casos de uso independentes.
*Contra:* aqui os quatro casos de uso compartilham quase todo o domínio; a
duplicação superaria o benefício.

## Alternativa escolhida

**C — hexagonal parcial, com critério declarado.**

## Justificativa

1. **O critério é falsificável:** existe porta se houver **duas implementações
   previstas** (uma delas já no MVP, como o mock) **ou** se a dependência tornar o
   teste do domínio impossível. Sem esse critério, "hexagonal" vira gosto pessoal
   e o código vira discussão.
2. **Atende o requisito explícito** de não acoplar ao fornecedor, sem pagar por
   abstração onde não há variação.
3. **O domínio fica testável sem infraestrutura**, e é onde mora a regra que mais
   muda (política de confiança, geração de nome, máquina de estados).
4. **A verificação é automática.** Fronteira arquitetural que depende de revisão
   humana degrada em três meses.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Mais arquivos que uma estrutura em camadas técnicas | Compensado pela testabilidade; e são **quatro** portas, não vinte |
| A regra "quando criar porta?" precisa ser lembrada em cada PR | Por isso está escrita aqui, com critério objetivo |
| Mapeamento entre modelo do banco e entidade de domínio | Aceito. É o que impede o schema do banco de virar o modelo de negócio |
| Curva para quem só viu MVC | O README explica em uma tabela ([05](../05-arquitetura.md)) |

**Assimetria assumida:** `application` conhece transação (é ela quem abre e fecha),
o que é um vazamento de infraestrutura para dentro. A alternativa "pura" (unidade
de trabalho abstrata) adiciona uma camada de indireção para esconder algo que
todo mundo já entende. **Vazamento consciente e localizado é melhor que abstração
que ninguém lê.**
