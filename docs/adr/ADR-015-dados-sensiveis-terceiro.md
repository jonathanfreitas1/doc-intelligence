# ADR-015 — Enviar dado pessoal sensível a fornecedor terceiro

**Status:** **Proposta — precisa de dono fora da engenharia** · **Data:** 2026-08-30 · **Peso:** 🔴 estrutural

## Contexto

O produto, funcionando exatamente como projetado, envia continuamente para um
fornecedor externo:

- documentos de identidade (nome, filiação, RG, CPF, foto);
- comprovantes de residência (endereço);
- contracheques e carteiras de trabalho (renda, vínculo, empregador);
- **laudos médicos** — dados sobre saúde;
- procurações e contratos (relações jurídicas).

Volume: 150 a 800 documentos/dia, ~55 mil/ano.

O enunciado estabelece o fornecedor externo como fato do ambiente (F-13, H10) e
pede explicitamente que eu **não invente requisitos legais sem justificativa**.
Então este ADR faz duas coisas: separa o que é engenharia do que não é, e nomeia
quem precisa decidir.

**Isto não é um risco de vazamento. É uma transferência contínua e intencional de
dado sensível para fora da organização, por desenho.** Um controle técnico não
resolve uma decisão desse tipo.

## Decisão proposta

Prosseguir com o fornecedor externo — que é a premissa do enunciado — **sob cinco
condições**, três das quais são de engenharia e já estão no MVP:

| # | Condição | Tipo | Estado |
|---|---|---|---|
| C1 | **Toda transferência é registrada e contável** — uma linha em `tentativa_processamento` por envio, com documento, modelo, momento | Engenharia | ✅ MVP |
| C2 | **Existe lista de tipos proibidos de sair** (RNF-27). Tipo na lista vai direto para conferência humana, sem tocar o fornecedor | Engenharia | ✅ MVP (estrutura) |
| C3 | **Minimização:** vai o documento, nunca o cadastro do cliente ou metadados de outros documentos | Engenharia | ✅ MVP |
| C4 | **Contrato de tratamento de dados** com o fornecedor, cobrindo: não-treinamento com os dados enviados, prazo de retenção do lado dele, região de processamento, subcontratados, e obrigações em caso de incidente | Jurídico/Comercial | ❌ **pendente** |
| C5 | **Decisão explícita e registrada de um sócio** sobre laudos médicos: enviar ou tratar 100% manualmente | Negócio | ❌ **pendente** |

**Sem C4 e C5, este ADR não sai de `Proposta`.** A engenharia pode construir tudo
o mais; ligar o fornecedor real em produção depende dessas duas.

## Alternativas consideradas

**A. Enviar tudo ao fornecedor externo.**
*A favor:* é a premissa do enunciado; maior cobertura; melhor economia.
*Contra:* maior exposição; inclui dado de saúde.

**B. Enviar tudo, exceto tipos sensíveis definidos** (ex.: laudos ficam manuais). ✅
*A favor:* reduz muito a exposição do dado de maior sensibilidade com perda
pequena de cobertura — laudos são, provavelmente, uma fração pequena do volume.
*Contra:* precisa classificar antes de decidir, e classificar já é uma chamada.
**Contorno:** um documento com tipo desconhecido que se revele laudo já foi
enviado uma vez para o classificador. Reduzir isso exigiria um classificador
local — evolução possível, não trivial.

**C. Modelo auto-hospedado / on-premise.**
*A favor:* nenhum dado sai.
*Contra:* contraria H10 e o enunciado ("modelo multimodal de terceiro"); custo de
infraestrutura e operação alto; qualidade tipicamente inferior em extração
multimodal. Registrada porque **é a resposta certa se o escritório decidir que
dado de saúde não pode sair** — e nesse caso o impacto arquitetural é trocar o
adaptador da porta ([ADR-004](ADR-004-porta-extrator.md)), não redesenhar o
sistema.

**D. Anonimizar antes de enviar.**
*Contra:* impossível por construção. O trabalho **é** extrair os dados pessoais do
documento; mascará-los antes destruiria o propósito.

**E. Não construir o produto.**
Registrada por honestidade: se o resultado da análise jurídica for que a
transferência não se sustenta, esta é a conclusão, e ela precisa ser dizível.

## Alternativa proposta

**B — enviar, com lista de tipos proibidos configurável, e as condições C1 a C5.**

## Justificativa

1. **A transferência é a premissa do problema.** O enunciado define o fornecedor
   externo como fato. Contestá-lo seria recusar o exercício, não fazer engenharia.
2. **A lista de tipos proibidos é barata agora e cara depois** — por isso está no
   MVP mesmo sem requisito. Retrofitar um caminho "este tipo não vai para a IA"
   depois significa mexer no worker, na política e nos estados.
3. **Contabilidade da transferência (C1) transforma prática difusa em número.**
   "Enviamos 47 laudos no mês passado" é uma frase que permite decidir; "usamos IA
   para processar documentos" não é.
4. **Os controles técnicos possíveis estão no MVP; os impossíveis estão nomeados.**
   Essa é a linha entre engenharia responsável e teatro de conformidade.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Exposição contínua de dado pessoal a terceiro | 🔴 **O risco central do produto**, aceito com condições e com dono |
| Depende de contrato que ainda não existe | Por isso o status é `Proposta` |
| A lista de tipos proibidos reduz a cobertura do produto | Menos automação, menos risco. É a troca que o escritório precisa fazer conscientemente |
| Classificar já expõe o documento | ⚠️ Limitação real da alternativa B, registrada. Mitigável no futuro com classificação local |

## O que eu afirmo e o que não afirmo

**Afirmo (H7):** o escritório é brasileiro, a LGPD se aplica, e laudos médicos são
dados sobre saúde — dado pessoal sensível pelo art. 11, com regime mais restritivo
que o de dado comum.

**Não afirmo, por não ter competência nem informação:** qual base legal ampara
cada tratamento; se é preciso consentimento específico para dado de saúde; se o
fornecedor se qualifica como operador; o prazo de retenção; se é necessário
relatório de impacto.

**Inventar esses requisitos seria pior que não tê-los** — criaria falsa sensação
de conformidade. O que engenharia faz é construir os controles que qualquer regime
exigiria e deixar as decisões marcadas com dono.

## Encaminhamento

1. Levar C4 e C5 a quem tem autoridade. Sem isso, o adaptador real não vai a
   produção — o mock cobre o desenvolvimento.
2. Definir a lista inicial de tipos proibidos com o escritório.
3. Reavaliar este ADR quando C4 e C5 forem respondidos; mudar o status para
   `Aceita` ou criar um sucessor.
