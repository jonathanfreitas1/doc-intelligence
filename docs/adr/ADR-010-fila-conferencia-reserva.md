# ADR-010 — Fila de conferência por reserva

**Status:** **Proposta** (projetada, não implementada no MVP) · **Data:** 2026-08-30 · **Peso:** 🟡 média

## Contexto

Fato F-16: duas pessoas do atendimento podem abrir a fila de conferência ao mesmo
tempo. Dois danos possíveis — trabalho duplicado (visível e irritante) e escrita
perdida (silenciosa e grave).

O enunciado pede explicitamente (item 10) uma estratégia para isso, mas a fatia
vertical da Trilha A é `receber → processar → persistir → consultar`. São escopos
diferentes ([Q6](../00-hipoteses-e-perguntas.md)).

## Decisão

**A fila entrega o próximo item; ninguém escolhe.**
`POST /v1/conferencia/proximo` reserva atomicamente
(`FOR UPDATE SKIP LOCKED`) com lease de 15 minutos, renovável e liberável.

Como rede de segurança, **lock otimista** no salvamento: `PATCH` exige `If-Match`
com a versão carregada e responde `409 CONFLITO_DE_VERSAO` com o estado atual.

**Implementação fora do MVP.** O que entra: a tabela `item_conferencia`, o estado
`AGUARDANDO_CONFERENCIA` alcançável, o motivo do roteamento persistido, o campo de
versão — e a mesma mecânica de `SKIP LOCKED` já implementada e testada na fila de
workers.

## Alternativas consideradas

| # | Alternativa | Evita trabalho duplicado? | Evita escrita perdida? | Veredito |
|---|---|---|---|---|
| A | Nada; lista aberta | ❌ | ❌ | Descartada |
| B | Só lock otimista | ❌ | ✅ | Insuficiente — o conflito aparece **depois** de 3 min de trabalho jogado fora |
| C | Lock pessimista ao abrir da lista | ⚠️ parcial | ✅ | Ainda há corrida entre ver a lista e abrir; trava presa quando alguém fecha o navegador |
| **D** | **Reserva atômica (fila, não catálogo)** | ✅ **por construção** | ⚠️ | **Escolhida como primária** |
| E | Partição por pessoa (par/ímpar) | ✅ | ✅ | Descartada: desbalanceia; quem pega os difíceis fica para trás e o trabalho não se redistribui |

**Escolhida: D + B.** D elimina a colisão normal por construção; B cobre o caso de
borda que D não cobre — reserva expirada, item pego por outra pessoa, e a primeira
volta e tenta salvar.

## Justificativa

1. **Eliminar por construção é melhor que detectar.** Duas pessoas nunca recebem o
   mesmo item porque nunca escolhem. Não há corrida a tratar.
2. **A técnica já está no sistema.** É o mesmo `SKIP LOCKED` da fila de workers
   ([ADR-002](ADR-002-postgres-como-fila.md)) — implementado, testado e entendido.
   Zero conceito novo.
3. **Lease resolve o abandono** sem intervenção: quem fecha o navegador devolve o
   item em 15 minutos.
4. **Sem escolha de item é decisão de produto deliberada.** Escolher da lista
   traria de volta a colisão e incentivaria pegar os fáceis, deixando os difíceis
   envelhecendo na fila.
5. **O lock otimista devolve o estado atual no `409`**, para que a interface mostre
   o que mudou em vez de só dizer "conflito" e perder o trabalho da pessoa.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| O conferente não escolhe o que fazer | Intencional. Se surgir necessidade real (um perfil que só confere laudos), a solução é **filtro na fila**, não escolha livre |
| Reserva de 15 min pode ser curta ou longa demais | Configurável; renovação automática enquanto a aba estiver aberta |
| Item abandonado espera o lease expirar | Mitigado pelo `/liberar` explícito |
| Duas mecânicas de proteção (reserva + versão) | Redundância deliberada: uma para o caso normal, outra para o de borda |

## Por que não está no MVP

Implementar a API sem a tela de conferência produz código sem usuário — e o
enunciado é explícito: *"uma fatia pequena, completa e bem estruturada é preferível
a várias funcionalidades incompletas"*.

**Isto é uma decisão de escopo, não uma lacuna de desenho.** O desenho está
completo aqui e em [10](../10-concorrencia.md); a implementação é a etapa 10 do
plano ([16](../16-plano-de-implementacao.md)).

⚠️ **Ponto para o dono do produto decidir:** se a avaliação valorizar mais ver a
concorrência *funcionando* do que ver a fatia vertical *completa*, esta é a
primeira coisa a acrescentar ao escopo. É a única decisão de escopo deste
documento que eu levaria de volta para discussão.
