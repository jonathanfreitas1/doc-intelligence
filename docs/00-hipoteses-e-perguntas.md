# 00 — Hipóteses e perguntas abertas

Este documento existe porque o enunciado descreve um ambiente, não uma
especificação. Tudo que eu precisei assumir para conseguir projetar está aqui,
numerado, e é referenciado pelo número no resto da documentação.

**Regra adotada:** nenhuma hipótese vira requisito silenciosamente. Se uma
hipótese for derrubada, os documentos que a citam precisam ser revisados.

---

## Hipóteses assumidas

| # | Hipótese | Por que precisei assumir | Impacto se estiver errada |
|---|---|---|---|
| **H1** | O padrão interno de nomenclatura não foi informado. Assumo um template configurável por tipo de documento, com um formato inicial proposto em [09](09-idempotencia-e-duplicidade.md) e [15](15-fatia-vertical.md). | O enunciado diz "renomear seguindo um padrão interno" sem dizer qual. | Baixo. O gerador de nome é uma função pura, isolada; trocar o template é trocar uma constante. |
| **H2** | Os campos relevantes de cada tipo de documento não foram informados. Proponho um conjunto mínimo por tipo, a validar com o escritório. | Sem isso não há schema de extração nem critério de "campo obrigatório faltante". | Médio. Muda os schemas e os prompts, não a arquitetura. |
| **H3** | "Aplicação cliente" significa um cliente HTTP genérico. WhatsApp e e-mail são **ingestores futuros** que chamarão a mesma API pública; não fazem parte do MVP. | O enunciado lista os canais como origem do problema, mas a fatia vertical começa em "receber documento". | Baixo para a arquitetura (a API é a mesma), alto para expectativa de escopo. **Confirmar.** |
| **H4** | Escritório único. Não há requisito de multi-tenant. | Nada no enunciado sugere vários escritórios. | Alto se errada: `escritorio_id` precisaria estar em todas as tabelas e em todo índice único desde o começo. Retrofit de tenant é caro. **Vale confirmar antes de codar.** |
| **H5** | Não há SLA declarado. Proponho como objetivo mensurável: p95 do tempo total (upload → resultado disponível) abaixo de 3 minutos em operação normal. | Sem um número, "performance" vira adjetivo e não dá para testar. | Baixo. É um alvo, não uma promessa contratual. |
| **H6** | Os volumes informados (150/dia, pico 800) são de documentos, não de páginas. Um PDF de 20 páginas conta como 1. | Ambíguo no enunciado e muda o custo de IA por um fator grande. | Alto no custo e no dimensionamento. **Confirmar.** |
| **H7** | O escritório é brasileiro e a LGPD se aplica. Laudos médicos são dado pessoal sensível (art. 11). | O enunciado diz "dados pessoais e alguns podem conter dados pessoais sensíveis" sem citar lei. | Não invento obrigações específicas: trato como "a validar com o jurídico" e projeto os controles técnicos que qualquer regime exigiria. |
| **H8** | Não há requisito declarado de retenção ou expurgo de documentos. Assumo guarda indefinida no MVP e registro isso como pendência de produção. | Nada foi dito. | Médio. Expurgo é fácil de adicionar se o modelo de dados guardar as datas certas — e ele guarda. |
| **H9** | Documentos em português, emitidos no Brasil. | Tipos listados (contracheque, carteira de trabalho, procuração) são brasileiros. | Baixo. |
| **H10** | Não há exigência de que o modelo rode on-premise. | Enunciado diz explicitamente "modelo multimodal de terceiro". | Se errada, derruba [ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md) e boa parte de [08](08-processamento-ia.md). |
| **H11** | O conferente é funcionário do escritório, autenticado, e o acesso é interno (não exposto à internet pública sem VPN/ingress controlado). | Nada foi dito sobre exposição. | Médio, afeta o modelo de autenticação. |
| **H12** | Não há requisito de retorno do arquivo renomeado fisicamente para outro sistema (GED, pasta de rede). O sistema **propõe** o nome e o expõe pela API. | "Propor um nome padronizado" é o verbo usado no enunciado. | Médio. Se for preciso escrever no GED, entra um adaptador de saída — que a arquitetura já comporta. |

---

## Perguntas que eu faria ao cliente antes de escrever a primeira linha

Estas não bloqueiam o MVP, mas mudam decisões concretas. Estão em ordem de
impacto.

1. **Qual é o padrão de nomenclatura, literalmente, com três exemplos reais?**
   (H1) É a única parte do produto onde errar significa retrabalho manual em 100%
   dos documentos.

2. **Quando o cliente reenvia, ele reencaminha o mesmo arquivo ou tira a foto de
   novo?** (ver [09](09-idempotencia-e-duplicidade.md)) A resposta decide se
   deduplicação por hash resolve 90% do problema ou 20% dele. Investir em hash
   perceptual antes de saber isso é chute caro.

3. **Um PDF de 20 páginas é um documento ou vinte?** (H6) Muda custo, latência e
   o próprio modelo de dados (um PDF pode conter RG + comprovante + contracheque
   grampeados no mesmo arquivo — caso comum na prática e não citado no enunciado).

4. **Quem assume a responsabilidade de enviar RG, contracheque e laudo médico
   para um fornecedor externo?** ([ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md))
   Isso é decisão de sócio, não de engenheiro. Há contrato de tratamento de dados
   com o fornecedor? Ele treina modelos com o que recebe? Em que país processa?

5. **Existe um tipo de documento que não pode sair da rede do escritório?**
   Se laudo médico for esse caso, o sistema precisa de uma lista de tipos que vão
   direto para conferência humana sem passar pela IA — o que é fácil de fazer
   agora e caro de fazer depois.

6. **Qual é o custo aceitável por documento?** Sem um teto, "custo" é um risco
   sem contorno. Com um teto, ele vira um alarme configurável.

---

## Coisas do enunciado que eu questiono

Um sênior que só concorda não está ajudando. Estes são os pontos onde eu
discordaria ou pediria mais evidência antes de aceitar.

### Q1. "Encaminhar documentos com baixa confiança para conferência humana"

Isso pressupõe que a confiança reportada pelo modelo é bem calibrada. Ela
tipicamente **não é**: modelos de linguagem são confiantes quando erram,
sobretudo em campo mal impresso, foto torta e nome próprio incomum — exatamente
o cenário descrito.

Consequência: o limiar de confiança pega os erros óbvios e deixa passar os erros
convictos. A mitigação correta não é um limiar mais alto (que joga tudo na fila e
mata o ganho do produto), e sim **amostragem de auditoria**: uma fração dos
documentos auto-aprovados vai para conferência mesmo com confiança alta, para
medir a taxa real de erro. Sem isso, ninguém sabe se o sistema está funcionando.

**Decisão:** limiar no MVP; amostragem de auditoria registrada como evolução
próxima e prioritária ([RF-E4](02-requisitos-funcionais.md)).

### Q2. O ganho de 4 minutos não é garantido pela extração

O tempo humano só cai se **conferir for mais rápido que digitar**. Uma tela de
conferência ruim pode custar 3 minutos por documento e transformar o projeto em
prejuízo. A tela de conferência está fora da fatia vertical, o que é correto para
esta entrega — mas significa que o número "4 minutos → X" ainda não pode ser
prometido.

**Decisão:** o modelo de dados registra `tempo_de_conferencia` desde o primeiro
dia, mesmo sem tela, para que a métrica exista quando a tela existir.

### Q3. Deduplicação exata pode resolver pouco

Ver pergunta 2 acima. Está em [09](09-idempotencia-e-duplicidade.md) com os dois
níveis de deduplicação propostos e a justificativa de por que só o primeiro entra
no MVP.

### Q4. "Ser consumido por outros sistemas internos" é um requisito vago

Consumido como? Polling? Webhook? Leitura direta do banco (por favor, não)?
Assumo API HTTP com polling no MVP e webhook como evolução, porque polling é
trivialmente correto e webhook exige garantia de entrega, retry e assinatura —
uma máquina de estados inteira que não cabe nesta fatia.

### Q5. Separar classificação de extração custa o dobro

Eu **recomendo** separar ([ADR-005](adr/ADR-005-duas-etapas.md)), mas o custo é
real: duas chamadas ao fornecedor por documento em vez de uma. A justificativa
(prompts por tipo, blast radius menor quando o prompt muda) precisa ser aceita
conscientemente, e o número precisa ser medido. Se o custo apertar, mitigar com
um modelo mais barato só para a classificação — não com a fusão das etapas.

### Q6. A fila de conferência não pertence a esta fatia

O enunciado pede, no item 10, uma estratégia de concorrência para duas pessoas na
fila de conferência — e a Trilha A define a fatia como `receber → processar →
persistir → consultar`. São coisas diferentes. **Projetei a concorrência por
completo em [10](10-concorrencia.md) e deixei a implementação fora do MVP**, com
o estado `AGUARDANDO_CONFERENCIA` já existente e alcançável. Uma fatia pequena e
completa vale mais que duas pela metade.
