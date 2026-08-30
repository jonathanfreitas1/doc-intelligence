# ADR-004 — Fornecedor de IA atrás da porta `ExtratorDeDocumento`

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🔴 estrutural

## Contexto

Requisito explícito do enunciado: *"quero uma arquitetura em que a aplicação não
fique fortemente acoplada ao fornecedor de IA"*. Somado aos fatos: o modelo será
substituído (F-05), os prompts mudarão muitas vezes (F-06), o fornecedor erra e
some (F-03, F-04), e o MVP deve rodar com mock.

## Decisão

Uma porta no domínio, com dois métodos (`classificar`, `extrair`), tipos próprios
e erros de domínio categorizados. Duas implementações: `ExtratorMock` (MVP) e
`ExtratorAnthropic` (futuro). Assinatura completa em
[08](../08-processamento-ia.md).

Três regras que dão dentes à porta:

1. **Nada do SDK atravessa a fronteira.** Nem tipo, nem erro, nem constante.
2. **`metadados` é obrigatório** — fornecedor, modelo solicitado e reportado,
   prompt e hash, duração, tokens, custo. Se fosse opcional, algum adaptador não
   preencheria e a rastreabilidade (RNF-36) viraria promessa quebrada.
3. **Erro é categoria fechada**, não string ([08](../08-processamento-ia.md)) — é o
   que permite decidir entre retry, conferência e falha.

## Alternativas consideradas

**A. Chamar o SDK direto no caso de uso.**
*A favor:* menos código, menos indireção.
*Contra:* viola o requisito explícito. Torna impossível testar sem rede.
Espalha tratamento de erro do fornecedor por toda a aplicação. E o mock do MVP
viraria um `if (ehTeste)` — a pior forma de mock que existe.

**B. Um wrapper fino** (uma classe que encapsula o SDK, sem interface).
*A favor:* isola o SDK em um arquivo.
*Contra:* sem interface, não há como injetar o mock sem monkey-patch; e o tipo do
SDK ainda vaza pela assinatura.

**C. Porta com dois métodos.** ✅

**D. Porta genérica de LLM** (`completar(prompt, imagens) → texto`).
*A favor:* reaproveitável para qualquer tarefa de IA futura.
*Contra:* **abstração no nível errado.** A aplicação passaria a conhecer prompts,
parsing e formato de resposta — que são justamente os detalhes específicos de
fornecedor que se queria esconder. Uma porta genérica de LLM vaza mais que uma
porta específica de tarefa.

**E. Uma porta por tipo de documento** (`ExtratorDeContracheque`, …).
*Contra:* sete interfaces quase idênticas. O tipo é **parâmetro**, não dimensão de
abstração.

## Alternativa escolhida

**C.**

## Justificativa

1. **A porta é definida pela necessidade do domínio** ("classifique isto",
   "extraia os campos deste tipo"), não pela capacidade do fornecedor. É o que
   torna a abstração estável: a necessidade não muda quando o fornecedor muda.
2. **Viabiliza o MVP com mock** sem contaminar o código de produção.
3. **Permite testar todos os caminhos de falha** — timeout, 429, indisponível,
   schema inválido, recusa de conteúdo — de forma determinística e sem rede
   (RNF-63). Sem a porta, esses caminhos ficariam sem teste, que é o que acontece
   na maioria dos sistemas que integram LLM.
4. **Concentra a camada anticorrupção em um lugar**: erro de biblioteca vira erro
   de domínio, resposta crua vira DTO validado, resposta fora do schema vira falha
   de tentativa.
5. **Uma suíte de contrato** ([15](../15-fatia-vertical.md)) roda contra
   *qualquer* adaptador e verifica timeout, categorização, validação e metadados.
   Isso transforma "a porta protege" de afirmação em teste.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Uma indireção entre caso de uso e fornecedor | É o requisito. Sem ela, não há mock nem troca. |
| Mapeamento manual de erros do fornecedor para categorias | ~30 linhas por adaptador, e é onde mora o conhecimento operacional que de outro modo ficaria implícito |
| A porta pode não caber num fornecedor futuro (ex.: um que classifique e extraia numa chamada só) | O adaptador pode implementar `classificar` guardando o resultado em cache para o `extrair` seguinte. Feio, mas contido em um arquivo |
| Risco de abstração prematura | Mitigado: já existem **duas** implementações no MVP (mock e, em seguida, o real). A variabilidade não é hipotética |

## O limite da promessa

Registrado como risco R-23 e detalhado na seção 8.10 de
[08](../08-processamento-ia.md):
a porta reduz a troca de fornecedor de "reescrever a aplicação" para "reescrever
um adaptador **e revalidar todos os prompts**". Prompts são afinados por modelo;
capacidades diferem (saída estruturada, suporte a PDF); qualidade difere.

**Isso não é uma falha do desenho — é o teto do que qualquer desenho consegue
entregar.** Está escrito aqui para que ninguém prometa "troca trivial de
fornecedor" para o negócio.
