# 04 — Riscos e fatos do ambiente

Cada fato do enunciado, sem exceção, com quatro respostas: **qual problema é**,
**como a arquitetura trata**, **entra no MVP ou fica registrado** e **por quê**.

Nível de risco = impacto × probabilidade, na minha avaliação.

---

## A. Processamento por IA

### F-01 · Cada chamada leva entre 5 e 40 segundos

**Problema.** Uma requisição HTTP síncrona de 40 s é inviável: estoura timeout de
proxy (30 s é o padrão de quase toda infraestrutura), prende conexão e worker do
servidor, e no pico de 800 documentos concentrados em 2 h significa dezenas de
conexões vivas sem fazer nada. Pior: quando o cliente desiste e reenvia, você
paga duas vezes pelo mesmo documento.

**Tratamento.** Fronteira assíncrona. `POST` responde `202` depois de persistir; o
processamento acontece em worker separado, consumindo uma fila. O cliente
acompanha por `GET`. ([ADR-001](adr/ADR-001-processamento-assincrono.md))

**MVP?** ✅ Sim, é o coração do desenho.

**Por quê.** É o fato que mais restringe a arquitetura. Tratar depois significaria
reescrever tudo — a fronteira síncrono/assíncrono não é refatorável, é
estrutural.

**Risco residual:** 🟢 baixo. Custo: complexidade de fila e de polling no cliente.

---

### F-02 · Cada documento processado gera custo

**Problema.** Custo é proporcional ao volume e invisível até a fatura chegar. Três
formas de queimar dinheiro sem perceber: processar duplicata, retry sem limite,
reprocessar sem necessidade.

**Tratamento.**
1. Deduplicação por hash **antes** de enfileirar ([09](09-idempotencia-e-duplicidade.md)).
2. Guarda de idempotência antes da chamada paga (RF-M12).
3. Retry limitado a 3, só para erro transitório (RNF-49/50).
4. **Custo estimado gravado por tentativa** — custo vira dado consultável, não
   surpresa mensal (RNF-54).
5. Teto diário de gasto que pausa o consumo da fila (RNF-58).

**MVP?** ✅ Itens 1 a 4. ⚠️ Item 5 proposto como MVP simples — vale discutir.

**Por quê.** Gravar custo por tentativa é quase de graça (é uma coluna) e
impossível de reconstruir depois. O teto é a única proteção contra um bug em loop.

**Risco residual:** 🟡 médio — a estimativa de custo depende de contagem de tokens
reportada pelo fornecedor, que pode estar errada ou ausente. Registra-se o que se
tem e marca-se `custo_estimado` como estimativa, não como verdade contábil.

---

### F-03 · O fornecedor pode retornar erro

**Problema.** Erros são heterogêneos e exigem reações opostas. `429` pede espera.
`500` pede retry. `400` de payload inválido é bug nosso e retry só repete o bug.
Resposta 200 com JSON fora do schema é o pior caso: parece sucesso.

**Tratamento.** Classificação de erro em categorias explícitas no adaptador:
`TIMEOUT`, `LIMITE_TAXA`, `INDISPONIVEL`, `ERRO_FORNECEDOR`, `SCHEMA_INVALIDO`,
`REQUISICAO_INVALIDA`, `RECUSA_DE_CONTEUDO`. Só as quatro primeiras são
retentáveis. `SCHEMA_INVALIDO` tem uma única tentativa de correção e depois falha.
A categoria é persistida na tentativa. ([08](08-processamento-ia.md))

**MVP?** ✅ Sim, com o mock capaz de produzir cada categoria.

**Por quê.** A categoria do erro é o que permite decidir. Um campo `erro: string`
não permite decidir nada, e é o que a maioria dos sistemas tem.

**Risco residual:** 🟢 baixo.

---

### F-04 · O fornecedor pode simplesmente não responder

**Problema.** Pior que erro: silêncio. Sem timeout, o worker fica preso para
sempre e a fila para com o worker vivo — o modo de falha mais difícil de
diagnosticar, porque nada está "quebrado".

**Tratamento.** Timeout duro de 45 s por chamada (RNF-48), abortando a conexão de
verdade (`AbortSignal`, não apenas uma Promise que rejeita). Timeout é categoria
retentável. Somado a: lease com expiração na fila, de modo que worker morto libere
o item automaticamente (RNF-51).

**MVP?** ✅ Sim. O mock precisa saber demorar mais que o timeout, senão esse
caminho nunca é testado.

**Por quê.** Timeout sem lease deixa a tarefa presa; lease sem timeout deixa o
worker preso. Os dois juntos é que fecham o buraco.

**Risco residual:** 🟢 baixo. **Circuit breaker fica fora** — com 3 tentativas e
backoff, o dano de um fornecedor fora do ar é limitado, e um breaker adiciona
estado global e um modo de falha novo (breaker preso aberto). Registrado como
evolução ([ADR-014](adr/ADR-014-fora-de-escopo.md)).

---

### F-05 · O modelo poderá ser substituído por outra versão

**Problema.** Duas armadilhas. (a) Se o modelo estiver pinado em alias flutuante,
o comportamento muda sozinho e ninguém consegue explicar por quê. (b) Se a versão
não for gravada, extrações antigas viram dados sem procedência.

**Tratamento.** Versão sempre explícita (RNF-64); versão **reportada** pelo
fornecedor gravada em cada tentativa (RNF-65); extrações antigas continuam
válidas, marcadas com o modelo que as produziu (RNF-66); possível rodar dois
modelos em paralelo sobre o mesmo documento para comparar (RNF-67).

**MVP?** ✅ Sim — é modelagem de dados, custa três colunas.

**Por quê.** É o requisito mais barato de atender agora e o mais caro de
retroagir: dado sem procedência não vira dado com procedência depois.

**Risco residual:** 🟢 baixo.

---

### F-06 · Os prompts mudarão diversas vezes no primeiro ano

**Problema.** Prompt é lógica de negócio disfarçada de texto. Sem versionamento,
uma mudança de prompt é uma mudança de comportamento não rastreável — e a
pergunta "por que este documento saiu diferente daquele?" fica sem resposta.

**Tratamento.** Prompts como arquivos no repositório, versionados por tipo,
identificados por `{tipo}@v{n}` e por hash do conteúdo
([ADR-006](adr/ADR-006-prompts-versionados.md)). Versão e hash gravados em cada
tentativa. Consulta e reprocessamento seletivo por versão (RNF-39, RNF-72).

**MVP?** ✅ Sim.

**Por quê.** O enunciado diz "diversas vezes"; um sistema que não sabe qual prompt
produziu qual dado fica ingerenciável em três meses.

**Trade-off registrado.** Prompt em arquivo exige deploy para mudar. A alternativa
(prompt em banco, editável por não-dev) traz edição sem revisão de código e um
caminho de mudança sem *code review* — perigoso quando prompt é regra de negócio.
Decisão: arquivo agora, banco quando existir alguém não-desenvolvedor com essa
responsabilidade formal.

**Risco residual:** 🟡 médio — hash detecta edição sem bump de versão, mas não
impede. Disciplina de equipe, com uma verificação simples de CI possível.

---

## B. Entrada dos documentos

### F-07 · Podem ser imagens ou PDFs

**Problema.** Formatos diferentes têm caminhos diferentes: um PDF pode ter várias
páginas, pode ser texto nativo (não precisaria de visão) ou digitalizado, e pode
conter **vários documentos grampeados** — caso comuníssimo em escritório e não
citado no enunciado.

**Tratamento MVP.** Ambos são aceitos e enviados ao modelo multimodal como estão.
Um PDF conta como um documento (H6).

**Fora do MVP, registrado.** Separação de PDF multi-documento (RF-E11). Isso
muda o modelo de dados de `documento` para `documento → páginas → documentos
lógicos`, o que é uma decisão estrutural que não se improvisa no meio da
implementação.

**Por quê.** Sem confirmar H6 com o escritório, implementar a separação é
adivinhar. Mas o risco é real e precisa estar visível: **se PDFs multi-documento
forem comuns, o produto entrega dado errado com confiança alta** — o pior tipo de
erro.

**Risco residual:** 🔴 alto, dependente de H6. É a pergunta 3 de
[00](00-hipoteses-e-perguntas.md) e a que eu faria primeiro.

---

### F-08 · Normalmente são fotografias originais de celular

**Problema.** Arquivos grandes (5–15 MB), HEIC no iPhone, metadados EXIF (que
incluem **geolocalização** — um dado pessoal que ninguém pediu para coletar), e
orientação registrada em EXIF que muitos leitores ignoram, fazendo a foto chegar
deitada no modelo.

**Tratamento MVP.** Limite de 25 MB; HEIC aceito; upload em streaming sem carregar
em memória (RNF-09).

**Fora do MVP, registrado.** Remoção de EXIF e normalização de orientação. ⚠️ Com
uma ressalva: **remover EXIF é privacidade, e é barato.** Eu recomendaria
incluir a remoção de EXIF no MVP mesmo — é uma linha de biblioteca e evita
armazenar a localização da casa do cliente sem propósito declarado. Fica como
ponto de decisão para você.

**Risco residual:** 🟡 médio (privacidade), 🟢 baixo (qualidade — modelos
multimodais atuais lidam bem com rotação).

---

### F-09 · Podem estar tortos

**Problema.** Reduz a confiança da extração e aumenta a taxa de conferência
humana, corroendo o ganho do produto.

**Tratamento MVP.** Nenhum. Documentos tortos que gerarem baixa confiança vão
para conferência — que é o caminho já projetado para "a máquina não teve certeza".

**Fora do MVP, registrado.** Pré-processamento (deskew, recorte, contraste) —
RF-E12.

**Por quê.** Adicionar visão computacional antes de **medir** se inclinação é
causa relevante de baixa confiança é otimização especulativa. A tabela de
tentativas + o motivo de roteamento darão esse número em uma semana de operação
real. Aí sim decide-se com dado.

**Risco residual:** 🟢 baixo — o caminho de degradação (conferência humana) já
existe e é o comportamento correto.

---

### F-10 · Chegam com nomes pouco úteis

**Problema.** O nome do arquivo não é fonte de informação — nem para
classificação, nem para deduplicação, nem para nada.

**Tratamento.** O nome original é armazenado **apenas como metadado de
proveniência** e nunca influencia decisão. A chave de armazenamento é um UUID
(RNF-16), e o nome proposto é gerado por regra determinística a partir dos campos
extraídos ([ADR-009](adr/ADR-009-nome-deterministico.md)).

⚠️ **Nota de privacidade frequentemente esquecida:** nomes de arquivo costumam
conter o nome da pessoa (`joao-da-silva-rg.jpg`). Por isso o nome original **não
aparece em log** (RNF-24).

**MVP?** ✅ Sim.

**Risco residual:** 🟢 baixo.

---

### F-11 · Não possuem validação no sistema de origem

**Problema.** Chega qualquer coisa: arquivo corrompido, print de conversa, áudio
renomeado, `.exe`, ZIP-bomb, PDF malicioso.

**Tratamento.** Validação real na borda: magic bytes (RNF-15), limite de tamanho
aplicado em streaming (RNF-19), lista branca de tipos, rejeição de arquivo vazio.
Documentos que não são documentos (print de conversa) passam na validação técnica
e são classificados como `DESCONHECIDO` — indo para conferência, que é o destino
certo.

**MVP?** ✅ Sim.

**Por quê.** É a fronteira de confiança do sistema. Validação frouxa aqui é
vulnerabilidade, não inconveniência.

**Risco residual:** 🟡 médio — PDFs com conteúdo ativo. Mitigado no MVP por não
renderizarmos PDF no servidor (só armazenamos e repassamos). Se um dia houver
render, precisa de sandbox. Registrado.

---

## C. Duplicidade

### F-12 · O mesmo documento pode ser enviado várias vezes

**Problema.** Custo duplicado com IA, registros duplicados na consulta, e
conferentes revisando o mesmo documento duas vezes — o desperdício mais irritante.

**Tratamento.** Duas camadas, das quais só a primeira entra no MVP:
1. **Hash SHA-256 exato**, calculado no recebimento, com índice único no banco.
   Pega o caso "reencaminhou o mesmo arquivo".
2. **Chave de negócio pós-extração** (tipo + identificador + competência),
   marcando *possível duplicata* sem bloquear. Pega "fotografou de novo" — RF-E6.

Detalhamento completo, incluindo por que a verificação é por índice único e não
por `SELECT` prévio, em [09](09-idempotencia-e-duplicidade.md).

**MVP?** ✅ Camada 1. ❌ Camada 2, registrada.

**Por quê.** A camada 1 é determinística, gratuita e resolve o caso do
reencaminhamento — que é a razão citada no enunciado ("o cliente pode reenviar; o
atendimento pode reenviar por precaução"): reenviar geralmente é reencaminhar o
mesmo arquivo. A camada 2 depende de extração confiável e de saber que o problema
existe ([Q3](00-hipoteses-e-perguntas.md)).

**Risco residual:** 🟡 médio. Se o padrão real for refotografar, a camada 1
resolve pouco e o custo de IA é maior que o previsto. **Mensurável desde o
primeiro dia** pela taxa de duplicatas detectadas × reclamações de duplicata na
fila.

---

## D. Dados

### F-13 · Dados pessoais e alguns sensíveis

**Problema.** Este é o fato de maior consequência de todo o enunciado, e o único
que engenharia sozinha não resolve. O sistema:
- armazena RG, CPF, comprovante de renda, laudo médico;
- **envia tudo isso para um terceiro** (o fornecedor de IA);
- expõe por API para "outros sistemas internos".

Laudo médico é dado sobre saúde (H7). O maior risco não é o vazamento de banco: é
que o produto, funcionando exatamente como projetado, transfere continuamente dado
sensível para fora da organização.

**Tratamento MVP.** Controles técnicos baratos e que só ficam mais caros depois:
autenticação em tudo; **zero dado pessoal em log, com teste automatizado**
(RF-M21 — este é o controle que eu mais defendo); blobs com chave gerada, fora da
webroot; minimização no envio ao fornecedor; estrutura para marcar tipos que **não
podem sair** (RNF-27).

**Tratamento em produção, registrado.** Criptografia em repouso; retenção e
expurgo; log de acesso a documento; OIDC com papéis; contrato com o fornecedor.

**Por quê a divisão.** Os controles do MVP são de projeto — retroagi-los custa
caro. Os de produção são de infraestrutura e contrato — adicioná-los depois é
normal e não muda o código.

**Risco residual:** 🔴 **alto e aceito conscientemente**, com dono definido.
[ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md) registra a decisão, as
condições e o que precisa ser verdade para ela se sustentar. Não invento
obrigações legais específicas: nomeio o regime aplicável (H7) e marco a validação
jurídica como pendência com responsável.

---

## E. Volume

### F-14 · 150 documentos/dia em média

**Problema.** Nenhum, tecnicamente. É volume trivial. O risco aqui é o oposto:
**superdimensionar**. Kafka, Kubernetes e microsserviços para 150 documentos/dia
seria a falha de engenharia mais provável deste projeto.

**Tratamento.** Uma aplicação, um banco, workers como processos. Sem Redis, sem
broker, sem orquestrador. ([ADR-002](adr/ADR-002-postgres-como-fila.md))

**MVP?** ✅ Sim.

**Risco residual:** 🟢 baixo — e a arquitetura tem caminho de evolução explícito
em [13](13-escalabilidade.md), o que é diferente de já estar
superdimensionada.

---

### F-15 · Picos de mais de 800 documentos, entre 9h e 11h

**Problema.** Concentração, não volume. ~480 documentos em 2 h. A 20 s por
documento, é mais trabalho do que a janela comporta em série: com um worker,
sobra backlog.

**Tratamento.** Fila com backlog explícito e visível (é uma tabela — dá para
consultar a profundidade e a idade do item mais antigo) + workers horizontais.
Cálculo em [13](13-escalabilidade.md): **4 workers absorvem o pico com folga**.
Se atrasar, atrasa de forma observável e drena sozinho.

**MVP?** ✅ Sim — a capacidade de rodar N workers é do desenho, não uma adição.

**Por quê.** A propriedade que importa não é "aguentar o pico", é **degradar
previsivelmente**: no pior caso o documento espera, e alguém consegue ver quanto.

**Risco residual:** 🟢 baixo. Nota: o pico também é de **upload** — 480 arquivos
de ~5 MB são ~2,4 GB de ingest em 2 h, o que uma máquina modesta suporta. No
cenário ×10, não suporta, e a resposta é upload direto para storage por URL
pré-assinada ([13](13-escalabilidade.md)).

---

## F. Conferência humana

### F-16 · Duas pessoas podem abrir a fila simultaneamente

**Problema.** Trabalho duplicado (as duas corrigem o mesmo documento) e
**escrita perdida** (a segunda a salvar sobrescreve a primeira sem ninguém notar
— o pior dos dois, porque é silencioso).

**Tratamento.** Fila de trabalho com **reserva**, não catálogo com escolha livre:
`POST /conferencia/proximo` entrega e reserva atomicamente
(`FOR UPDATE SKIP LOCKED`), com lease expirável. Como rede de segurança, lock
otimista por versão no salvamento, devolvendo `409` em conflito.
Detalhes e alternativas descartadas em [10](10-concorrencia.md).

**MVP?** ❌ **Projetado por completo, não implementado** — ver
[Q6](00-hipoteses-e-perguntas.md). O mesmo mecanismo (`SKIP LOCKED` + lease)
**é** implementado no MVP para a fila de workers, então a técnica está exercitada
e testada; só a fila de conferência fica de fora.

**Por quê.** A Trilha A define a fatia como `receber → processar → persistir →
consultar`. Meia fila de conferência sem tela de conferência não é uma
funcionalidade — é código sem usuário. "Uma fatia pequena, completa e bem
estruturada é preferível a várias funcionalidades incompletas."

**Risco residual:** 🟢 baixo — a decisão é de escopo, e o desenho está pronto.

---

## Riscos que eu adiciono (não estão no enunciado)

| ID | Risco | Por que importa | Tratamento |
|---|---|---|---|
| **R-17** | **Confiança do modelo é mal calibrada** — ele erra com convicção. | Fura o limiar e entrega dado errado como auto-aprovado. É o risco que pode **fazer o produto ser pior que o processo manual**. | Amostragem de auditoria (RF-E4). No MVP: motivo de roteamento persistido, para permitir a medição. 🔴 alto. |
| **R-18** | **Conferir pode ser tão lento quanto digitar** ([Q2](00-hipoteses-e-perguntas.md)). | Anula o ganho de 4 min. | Medir tempo de conferência desde o começo; campo previsto no modelo. 🟡 médio. |
| **R-19** | **PDF com múltiplos documentos** (F-07). | Entrega dado errado com confiança alta. | Confirmar H6 antes de codar. 🔴 alto. |
| **R-20** | **Deriva de prompt** — mexer no prompt de um tipo degrada outro. | Regressão silenciosa. | Prompts por tipo (RNF-70) limitam o raio; conjunto de documentos de regressão é evolução recomendada. 🟡 médio. |
| **R-21** | **Banco como ponto único de falha** — ele é dados, fila e lock. | Se cai, o sistema inteiro cai. | Aceito no MVP; réplica gerenciada em produção. 🟡 médio. |
| **R-22** | **O fornecedor pode recusar o conteúdo** (documento de identidade acionando política de segurança do modelo). | Falha permanente que parece bug e não é. | Categoria `RECUSA_DE_CONTEUDO` distinta, roteando direto para conferência sem retry. 🟡 médio. |
| **R-23** | **Preso ao fornecedor por comportamento, não por código.** Mesmo com a porta, os prompts são afinados para um modelo específico. | A porta reduz o custo de troca, não o elimina. Prometer "troca trivial de fornecedor" seria desonesto. | Suíte de contrato da porta ([15](15-fatia-vertical.md)) mede quanto do comportamento é portável. 🟡 médio — registrado explicitamente para não gerar expectativa falsa. |
