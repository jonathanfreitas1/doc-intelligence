# ADR-014 — O que **não** será implementado

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🔴 estrutural

## Contexto

Um MVP definido apenas pelo que inclui cresce até não caber. E a documentação de
um projeto avaliado por engenheiros precisa deixar claro *"não apenas o que foi
feito, mas principalmente o que não foi feito e por quê"*.

Este é o ADR mais importante da lista, porque é o único que protege o escopo.

## Decisão

Os itens abaixo **não** entram no MVP. Cada um tem motivo e **gatilho** — o sinal
observável que faria valer a pena implementá-lo. Sem gatilho, "evolução futura" é
só uma forma educada de "nunca".

---

## Fora do escopo

### 1. Interface de usuário
**Por quê:** a fatia é `receber → processar → persistir → consultar`. Uma UI é
outra fatia inteira e não demonstra nada de arquitetura que a API já não
demonstre.
**Gatilho:** a conferência humana entrar em escopo — a UI é o produto ali.

### 2. Fila de conferência e correção humana
**Por quê:** [Q6](../00-hipoteses-e-perguntas.md) e
[ADR-010](ADR-010-fila-conferencia-reserva.md). API sem tela é código sem usuário.
**Já pronto:** desenho completo, tabela, estado alcançável, motivo do roteamento,
campo de versão e a mesma mecânica de `SKIP LOCKED` implementada na fila de
workers.
**Gatilho:** próxima fatia (etapa 10 do plano).

### 3. Ingestão de WhatsApp e e-mail
**Por quê:** cada canal é uma integração própria — webhook da Meta, IMAP, anexos,
spam, threading. **Não muda a arquitetura do núcleo**: todos viram clientes do
mesmo `POST /documentos` (H3).
**Gatilho:** o MVP validado com uso real por API.

### 4. Provedor de IA real
**Por quê:** o enunciado autoriza mock. E a decisão de enviar dado sensível a um
terceiro precisa de dono ([ADR-015](ADR-015-dados-sensiveis-terceiro.md)).
**Já pronto:** porta, categorias de erro, timeout, retry, versionamento e uma
suíte de contrato que qualquer adaptador precisa passar.
**Gatilho:** ADR-015 aprovado.

### 5. Deduplicação perceptual
**Por quê:** [ADR-007](ADR-007-deduplicacao-hash.md). Falso positivo descarta o
documento de outra pessoa, e ninguém sabe ainda se o problema existe
([Q3](../00-hipoteses-e-perguntas.md)).
**Gatilho:** conferência marcar muito mais repetidos do que o hash exato detecta.

### 6. Pré-processamento de imagem (deskew, recorte, contraste)
**Por quê:** otimização especulativa. Modelos multimodais atuais toleram bem
rotação, e ninguém mediu se foto torta é causa relevante de baixa confiança.
**Gatilho:** `motivo_roteamento` mostrar concentração de baixa confiança
correlacionada a qualidade de imagem.

### 7. Webhooks de conclusão
**Por quê:** exigem entrega garantida, retry, assinatura e endpoint do consumidor —
uma máquina de estados inteira. Polling resolve hoje com 5% do código.
**Gatilho:** um consumidor reclamar do polling, ou o volume de polling incomodar.

### 8. Circuit breaker
**Por quê:** com 3 tentativas e backoff, o dano de um fornecedor fora do ar já é
limitado. O breaker adiciona estado compartilhado e um modo de falha novo —
breaker preso aberto rejeitando trabalho depois que o fornecedor voltou.
**Gatilho:** > 2.000 documentos/dia **e** instabilidade recorrente do fornecedor.

### 9. Métricas Prometheus, tracing distribuído, alertas, painel
**Por quê:** os números **já existem** em SQL ([11](../11-observabilidade.md)).
Falta a apresentação, não o dado. Dois processos não justificam tracing. Alertas
sem limiar calibrado com operação real seriam chute.
**Gatilho:** um terceiro serviço (tracing); alguém de plantão (alertas); o
atendimento precisar olhar sozinho (painel).

### 10. Multi-tenant
**Por quê:** H4. Ninguém pediu.
**Gatilho:** um segundo escritório. ⚠️ **Retrofit é caro** — `escritorio_id`
precisaria entrar em todas as tabelas e em todos os índices únicos. É a hipótese
que eu mais gostaria de confirmar antes de escrever a primeira migração.

### 11. Criptografia de coluna, retenção e expurgo
**Por quê:** P3 e P6 em [12](../12-seguranca-e-privacidade.md). Sem requisito
declarado (H8), e as datas necessárias já são gravadas.
**Gatilho:** decisão jurídica sobre retenção.

### 12. Separação de PDF multi-documento
**Por quê:** muda o modelo de dados de `documento` para `documento → páginas →
documentos lógicos`. É decisão estrutural, não improviso (H6, RF-E11).
**Gatilho:** ⚠️ **confirmar H6.** Se PDFs com vários documentos grampeados forem
comuns, isto sobe para o topo da lista — é o R-19, um dos dois riscos vermelhos.

### 13. Reprocessamento em lote
**Por quê:** precisa de controle de vazão e de custo, que é mais trabalho do que
parece. No MVP, chamar `POST /reprocessar` em script resolve, sem código novo.
**Gatilho:** primeira mudança de prompt que exija reprocessar centenas de
documentos.

### 14. Amostragem de auditoria
**Por quê:** depende da conferência humana existir.
**Gatilho:** conferência implementada. ⚠️ **É a evolução mais importante da lista**
— sem ela, ninguém sabe a taxa real de erro do sistema
([Q1](../00-hipoteses-e-perguntas.md), R-17). Não deve ficar esperando muito.

### 15. Vínculo com cliente e processo
**Por quê:** o enunciado não pede. É provavelmente o próximo requisito real do
negócio — mas modelá-lo agora, sem ninguém para corrigir, é modelá-lo errado.
**Gatilho:** o escritório dizer como quer vincular.

---

## Justificativa geral

1. **Escopo protegido é escopo entregue.** Cada item acima é defensável
   individualmente; juntos, transformariam uma fatia completa em várias
   incompletas — exatamente o que o enunciado pede para evitar.
2. **Nada aqui é bloqueado pelo desenho atual.** Todos são aditivos. Os únicos com
   custo de retrofit são multi-tenant (10) e PDF multi-documento (12), e ambos
   estão marcados como **hipóteses a confirmar antes de codar**.
3. **Gatilho declarado é a diferença entre adiar e abandonar.**

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| O sistema não é utilizável por uma pessoa (sem UI) | Aceito: o consumidor do MVP é sistema |
| O ciclo do produto não fecha (baixa confiança não é resolvida) | ⚠️ O maior custo. O documento **chega** ao estado correto, mas ninguém o tira de lá |
| Sem provedor real, a qualidade da extração é desconhecida | Aceito: o enunciado autoriza mock, e a fatia demonstra a arquitetura, não a acurácia |
| Riscos vermelhos (R-17, R-19) ficam sem tratamento no MVP | Aceito e **registrado**, com dono e gatilho |
