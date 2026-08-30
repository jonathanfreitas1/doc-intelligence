# ADR-007 — Deduplicação por hash SHA-256 exato

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟠 alta

## Contexto

Fato F-12: o mesmo documento chega várias vezes, porque o cliente reenvia e o
atendimento reenvia por precaução. Cada processamento custa dinheiro (F-02) e
gera retrabalho humano na fila de conferência.

Duas pessoas podem enviar o mesmo arquivo simultaneamente — a duplicidade tem
componente de concorrência, não só de repetição no tempo.

## Decisão

**SHA-256 do binário**, calculado em streaming durante o upload, com **índice
único** em `documento.hash_conteudo`.

- Verificação **antes** de enfileirar — a duplicata nunca gera custo.
- Duplicata **não** cria documento; cria um `recebimento` apontando para o
  existente, com `foi_duplicata = true`.
- Resposta `200` (não `409`) com `duplicado: true`.
- A garantia é a **violação do índice único**, não um `SELECT` prévio.

Detalhamento em [09](../09-idempotencia-e-duplicidade.md).

## Alternativas consideradas

**A. Não deduplicar.**
*Contra:* custo multiplicado por um fator desconhecido, fila humana poluída,
consulta com registros repetidos. O enunciado trata a duplicidade como fato do
ambiente — ignorá-la seria ignorar o enunciado.

**B. Hash exato (SHA-256).** ✅

**C. Hash perceptual** (pHash/dHash) com limiar de distância.
*A favor:* pegaria "fotografou de novo", que o hash exato não pega.
*Contra:* **falso positivo é destrutivo** — dois RGs diferentes fotografados no
mesmo fundo, com a mesma iluminação, podem ficar dentro do limiar, e o sistema
descartaria o documento de outra pessoa. Trocar "processar duas vezes" (caro) por
"perder o documento de um cliente" (grave) é um mau negócio. Além disso: exige
calibração com documentos reais que não temos, e não funciona para PDF sem
renderizar página.

**D. Chave de negócio pós-extração** (tipo + CPF + competência).
*A favor:* pega refotografia sem falso positivo de imagem.
*Contra:* acontece **depois** da extração — não evita o custo de IA, só o
retrabalho humano. E depende de extração confiável, que é o que estamos tentando
validar.

**E. Hash exato + chave de negócio como segundo nível.** ✅ como evolução (RF-E6).

## Alternativa escolhida

**B no MVP; E como evolução planejada.**

## Justificativa

1. **Determinístico, sem falso positivo.** Hash igual ⇒ bytes iguais ⇒ mesmo
   documento. Não há decisão de limiar, não há calibração, não há como errar.
2. **Custa quase nada.** O hash é calculado durante a gravação que já
   aconteceria; o arquivo é lido uma vez só.
3. **Acontece antes do custo**, que é o ponto inteiro.
4. **Resolve o caso citado no enunciado.** "Reenviar" e "reenviar por precaução"
   normalmente significam reencaminhar o **mesmo arquivo** — no WhatsApp,
   encaminhar preserva os bytes.
5. **O índice único resolve a corrida de graça** (RNF-42, [10](../10-concorrencia.md)).
6. **A camada 2 é aditiva.** Nada do que se faz agora precisa ser desfeito para
   adicioná-la.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| **Não pega foto refeita do mesmo documento** | ⚠️ A limitação principal, escrita e não escondida. É a [pergunta 2](../00-hipoteses-e-perguntas.md) que eu faria ao cliente antes de investir mais |
| Não pega o mesmo documento em resoluções/formatos diferentes | Idem |
| Um byte de diferença (recompressão do WhatsApp, metadado EXIF) já muda o hash | Real, e é justamente por isso que a camada 2 existe no plano |
| Escopo do hash é global, não por cliente | Se dois clientes enviarem literalmente o mesmo arquivo, viram um documento com dois recebimentos. Aceitável — e detectável, porque os recebimentos guardam a origem |

## Como decidir se vale investir no nível 2 ou 3

Sem construir nada: comparar **duplicatas exatas detectadas** com **itens que a
conferência marcar como repetidos**. Se o segundo for muito maior, o padrão real é
refotografia e o investimento se justifica.

Os dois números saem dos dados que o MVP já grava. **Medir antes de construir** é
a decisão aqui — não "hash exato é suficiente".
