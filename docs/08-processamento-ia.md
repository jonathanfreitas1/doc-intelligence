# 08 — Processamento de IA

O requisito explícito é: **a aplicação não pode ficar fortemente acoplada ao
fornecedor de IA.** Este documento mostra como, e onde essa promessa tem limite.

---

## 8.1 A porta

```
porta ExtratorDeDocumento

  classificar(entrada: ArquivoParaAnalise, ctx: ContextoDeExecucao)
      → ResultadoClassificacao

  extrair(entrada: ArquivoParaAnalise, tipo: TipoDocumento, ctx: ContextoDeExecucao)
      → ResultadoExtracao
```

```
ArquivoParaAnalise   { fluxo | caminho, mimeType, tamanhoBytes, hashConteudo }
ContextoDeExecucao   { correlationId, sinalDeAborto, prazoMs }

ResultadoClassificacao { tipo: TipoDocumento, confianca: 0..1, metadados }
ResultadoExtracao      { campos: Record<string, valor>,
                         confiancaPorCampo: Record<string, 0..1>,
                         metadados }

metadados  { fornecedor, modeloSolicitado, modeloReportado,
             promptId, promptHash, schemaVersao,
             duracaoMs, tokensEntrada, tokensSaida, custoEstimadoMicros }
```

Três propriedades dessa assinatura merecem justificativa:

**`metadados` é obrigatório, não opcional.** Se o adaptador *puder* não informar
modelo e prompt, algum adaptador não vai informar, e a rastreabilidade (RNF-36)
vira uma promessa quebrada em produção. O tipo força.

**`ctx` carrega o sinal de aborto.** Timeout precisa **cancelar a conexão**, não
apenas rejeitar uma promessa enquanto o corpo continua sendo baixado. É a
diferença entre um timeout que libera recurso e um que só finge.

**A porta não conhece prompt.** Prompt é detalhe do adaptador. O domínio pede
"classifique isto"; qual texto foi enviado é assunto de quem fala com o
fornecedor. Se `prompt` fosse parâmetro da porta, o domínio conheceria a técnica
de implementação de um fornecedor específico — e a porta deixaria de proteger.

### Erros da porta

O adaptador **nunca** deixa vazar erro de biblioteca. Traduz para um erro de
domínio com categoria fechada:

| Categoria | Origem típica | Retentável? | Destino ao esgotar |
|---|---|---|---|
| `TIMEOUT` | prazo estourado | ✅ | `FALHA_PERMANENTE` |
| `LIMITE_TAXA` | 429 | ✅ (com respeito a `Retry-After`) | `FALHA_PERMANENTE` |
| `INDISPONIVEL` | 502/503/504, rede | ✅ | `FALHA_PERMANENTE` |
| `ERRO_FORNECEDOR` | 500 | ✅ | `FALHA_PERMANENTE` |
| `SCHEMA_INVALIDO` | 200 com JSON fora do contrato | ⚠️ **uma** repetição | `AGUARDANDO_CONFERENCIA` |
| `REQUISICAO_INVALIDA` | 400, 401, 413 | ❌ | `FALHA_PERMANENTE` |
| `RECUSA_DE_CONTEUDO` | política do modelo recusou analisar | ❌ | `AGUARDANDO_CONFERENCIA` |

Duas escolhas não óbvias:

**`SCHEMA_INVALIDO` não é sucesso ruim, é falha.** Uma resposta `200` com JSON
malformado ou campo de tipo errado é o modo de falha mais perigoso de LLM, porque
parece que deu certo. Ela nunca vira extração. Uma repetição (o modelo às vezes
acerta o formato na segunda) e, persistindo, o documento vai para conferência
humana — não para `FALHA_PERMANENTE`, porque o documento provavelmente está bom e
o problema é nosso.

**`RECUSA_DE_CONTEUDO` não é retentável e não é falha.** Modelos ocasionalmente
recusam analisar documento de identidade por política própria. Repetir gasta
dinheiro para receber a mesma recusa. O caminho certo é o humano — que é
exatamente o caminho que já existe. (R-22)

---

## 8.2 Duas etapas: classificar, depois extrair

```
    documento
        │
        ▼
  ┌──────────────────────────────┐
  │ ETAPA 1 — classificar        │   prompt: classificacao@v3
  │ modelo econômico             │   saída:  { tipo, confianca }
  └──────────┬───────────────────┘
             │
        tipo confiável?
             │ não ─────────────► AGUARDANDO_CONFERENCIA
             │                    (sem gastar a etapa 2)
             ▼ sim
  ┌──────────────────────────────┐
  │ ETAPA 2 — extrair            │   prompt: {tipo}@v{n}
  │ modelo forte                 │   schema: só os campos daquele tipo
  └──────────┬───────────────────┘
             ▼
     política de confiança → PROCESSADO | AGUARDANDO_CONFERENCIA
```

**Por quê** ([ADR-005](adr/ADR-005-duas-etapas.md)):

1. **Blast radius.** Os prompts mudarão muitas vezes (F-06). Com prompts por tipo,
   ajustar contracheque não pode quebrar identidade. Com um prompt único para sete
   tipos, toda mudança arrisca tudo.
2. **Economia no caso ruim.** Tipo desconhecido corta antes da extração cara.
3. **Modelo por etapa.** Classificar em sete rótulos é tarefa fácil; extrair campo
   de foto torta não é. Etapas separadas permitem modelo barato em uma e forte na
   outra.
4. **Schema menor.** Um schema por tipo em vez de uma união discriminada gigante.
   Menos ambiguidade, menos alucinação de campo inexistente.

**O custo, dito abertamente** ([Q5](00-hipoteses-e-perguntas.md)): duas chamadas
por documento em vez de uma. Se a etapa 1 usar um modelo econômico, o acréscimo é
pequeno em dinheiro e real em latência (dois `5–40 s` em série). Como o
processamento é assíncrono, latência é o recurso que sobra. Se a medição mostrar
que não compensa, a alternativa (uma chamada com união discriminada) é uma troca
de adaptador — o domínio não muda.

---

## 8.3 Timeout

| Parâmetro | Valor | Justificativa |
|---|---|---|
| Timeout por chamada | **45 s** | O fato é 5–40 s. 45 dá margem ao caso lento legítimo sem esperar por um travamento. Configurável. |
| Prazo total da tarefa | **120 s** | Cobre duas etapas + overhead. Impede que um documento consuma um worker indefinidamente. |
| Lease da tarefa | **5 min** | Bem acima do prazo total, para que só expire quando o worker de fato morreu — e não porque estava lento. |

Timeout **cancela a conexão** (`AbortSignal`). Um timeout que apenas rejeita a
promessa deixa a requisição correndo, consumindo socket e possivelmente sendo
cobrada.

⚠️ **Ponto honesto:** timeout não garante que não fomos cobrados. O fornecedor
pode ter processado e nós desistido. Por isso a tentativa é gravada **antes** da
chamada, com estado `EM_ANDAMENTO` — para que o custo possivelmente incorrido
tenha um registro, mesmo sem resultado.

---

## 8.4 Retry

```
tentativa 1 falha (categoria retentável)
   └► reagenda em  2s ± jitter(0–50%)
tentativa 2 falha
   └► reagenda em  8s ± jitter
tentativa 3 falha
   └► FALHA_PERMANENTE, visível, reprocessável
```

- Base 2 s, fator 4, máximo 3 tentativas, teto de 60 s.
- **Jitter é obrigatório.** Sem ele, N workers que falharam juntos (fornecedor
  fora do ar) voltam exatamente juntos e martelam o fornecedor em uníssono no
  momento em que ele tenta se recuperar.
- `429` com `Retry-After` **respeita o header** em vez do backoff próprio.
  Ignorar `Retry-After` prolonga o bloqueio.
- O backoff é implementado por `tarefa.visivel_em`, não por `sleep` no worker.
  Worker dormindo é worker desperdiçado — e um reinício perderia o agendamento.

**Por que 3 e não 5 ou infinito.** Cada tentativa custa dinheiro (F-02). Três
cobre falha transitória real; além disso, a evidência é de problema sistêmico, e
insistir contra um fornecedor fora do ar é uma fatura, não uma estratégia
(RNF-57). Falha permanente **não perde o documento**: ele fica visível e
reprocessável, e reprocessar é uma chamada de API.

---

## 8.5 Indisponibilidade prolongada

O que acontece se o fornecedor cair por duas horas — no pico:

1. Recebimento **continua funcionando** (RNF-01). Nenhum documento é perdido.
2. Tarefas falham, fazem backoff, esgotam as 3 tentativas, viram
   `FALHA_PERMANENTE`.
3. A fila fica vazia e o backlog aparece como documentos em falha — visíveis por
   `GET /v1/documentos?estado=FALHA_PERMANENTE`.
4. Quando o fornecedor volta, um reprocessamento em lote (RF-E10) recupera tudo.

**Ponto fraco reconhecido:** no MVP, esse "reprocessamento em lote" é chamar
`POST /reprocessar` N vezes, em script. Não é elegante, mas é operável e não exige
código novo. O endpoint de lote é evolução justamente porque precisa de controle
de vazão e de custo — que é mais trabalho do que parece.

**Por que não circuit breaker.** Ele evitaria as tentativas inúteis durante a
queda. Mas: (a) com 3 tentativas e backoff, o desperdício já é limitado; (b) o
breaker introduz estado compartilhado entre workers e um modo de falha novo —
breaker preso aberto rejeitando trabalho depois que o fornecedor já voltou. Para
o volume deste sistema, o remédio custa mais que a doença. Registrado como
evolução com gatilho explícito: **quando o volume passar de ~2.000 documentos/dia,
o breaker passa a valer a pena.**

---

## 8.6 Custo

| Controle | Como | MVP? |
|---|---|---|
| Não processar duplicata | Hash antes de enfileirar | ✅ |
| Não processar o que já foi processado | Guarda de idempotência por (documento, prompt@v, modelo@v) | ✅ |
| Não repetir sem limite | 3 tentativas, só transitório | ✅ |
| Saber quanto se gastou | `custo_estimado_micros` por tentativa | ✅ |
| Cortar cedo no caso ruim | Tipo desconhecido não chega à etapa 2 | ✅ |
| Modelo barato onde dá | Classificação com modelo econômico | ✅ (estrutura) |
| **Teto diário de gasto** | Verificação antes do claim; ao atingir, o worker **para de consumir** e loga em nível de alerta | ⚠️ proposto |
| Alerta de anomalia de custo | Comparação com a média móvel | ❌ evolução |

O teto diário (RNF-58) é o único item da lista que eu **defenderia** incluir no
MVP mesmo sendo "extra": é uma consulta SQL e um `if`, e é a única proteção contra
um laço acidental gastando a noite inteira. O modo de falha dele é benigno — a
fila para de drenar e os documentos esperam, que é exatamente o comportamento
quando o fornecedor cai.

Custo é gravado em **inteiro de micro-unidades**, nunca ponto flutuante. Somar
milhares de `float` de dinheiro acumula erro.

---

## 8.7 Versionamento

### Modelo

- Sempre pinado em versão explícita. **Nunca alias flutuante** — um alias faz o
  comportamento mudar sozinho e torna a regressão inexplicável (RNF-64).
- Grava-se o solicitado **e** o reportado (RNF-65).
- Trocar de versão é mudança de configuração + entrada de auditoria.
- Extrações antigas continuam válidas e marcadas com o modelo que as produziu.

### Prompt

Estrutura no repositório:

```
prompts/
  classificacao/
    v1.md  v2.md  v3.md      ← v3 é a corrente
  comprovante-residencia/
    v1.md  v2.md
  identidade/
    v1.md
  …
prompts/indice.ts            ← qual versão está em uso por tipo
```

- Identificador: `{tipo}@v{n}`. Hash SHA-256 do conteúdo gravado junto (RNF-69) —
  o id diz o que achamos que rodou, o hash diz o que rodou.
- Carregados e hasheados na inicialização; **arquivo faltando derruba o processo
  no boot**, não na primeira requisição às 9h05 do pico.
- Versão do **schema de saída** é separada da versão do prompt (RNF-71): mudar a
  redação e mudar o formato são eventos com consequências diferentes.

**Por que arquivo e não banco** ([ADR-006](adr/ADR-006-prompts-versionados.md)):
prompt é regra de negócio. Em arquivo, ele passa por *pull request*, tem diff,
tem histórico e sobe junto com o código que espera aquele formato. Em banco, ele
muda sem revisão e pode divergir do schema que a aplicação valida — e a
descoberta desse desencontro é uma noite de plantão. O custo (precisa de deploy
para mudar) é aceito e reversível: quando existir um responsável não-desenvolvedor
formal por prompts, migra-se para banco com uma tabela versionada.

---

## 8.8 Resposta estruturada e confiança

O adaptador **exige** saída estruturada do fornecedor (JSON schema / *structured
output* / *tool use*, conforme o que o fornecedor oferece) e **revalida** contra o
schema Zod do tipo antes de devolver. Confiar na promessa do fornecedor de
respeitar o schema, sem validar, é a origem clássica de dado corrompido em
produção.

### O problema da confiança

**Aqui há uma limitação que precisa estar escrita**: a "confiança" que um LLM
reporta é uma autoavaliação, não uma probabilidade calibrada. Ela é útil como
sinal ordinal (0,4 costuma ser pior que 0,9) e **não** confiável como
probabilidade (0,9 não significa 10% de erro). ([Q1](00-hipoteses-e-perguntas.md),
R-17)

Consequências assumidas no desenho:

1. O limiar é **configurável por tipo**, não uma constante global — porque a
   calibração varia por tipo de documento e só se descobre medindo.
2. O **motivo** do roteamento é persistido, para permitir análise posterior de
   onde o limiar erra.
3. Campo obrigatório **ausente** manda para conferência independentemente de
   confiança — ausência é um fato, não uma estimativa, e é o sinal mais
   confiável que temos.
4. Tipo `DESCONHECIDO` nunca é auto-aprovado.
5. **Amostragem de auditoria** (RF-E4) é a única forma de medir a taxa real de
   erro, e está registrada como evolução prioritária.

### Política de confiança (domínio puro)

```
destino(classificacao, extracao, tipo):
    se tipo == DESCONHECIDO                          → CONFERENCIA (TIPO_DESCONHECIDO)
    se tipo ∈ tiposProibidosParaIA                   → CONFERENCIA (TIPO_NAO_PROCESSAVEL_POR_IA)
    se classificacao.confianca < limiar[tipo].classificacao
                                                     → CONFERENCIA (CONFIANCA_CLASSIFICACAO…)
    se algum campo obrigatório ausente               → CONFERENCIA (CAMPO_OBRIGATORIO_AUSENTE)
    se min(confiança dos obrigatórios) < limiar[tipo].campo
                                                     → CONFERENCIA (CONFIANCA_CAMPO…)
    senão                                            → AUTOMATICO
```

Função pura, sem I/O, testável exaustivamente sem banco e sem IA. É o coração da
regra de negócio e por isso mora no domínio, não no adaptador nem no worker.

Limiares iniciais propostos (a calibrar com dado real — são chute honesto, não
ciência): classificação 0,85; campo 0,80; laudo e identidade mais altos (0,90),
porque errar RG e dado de saúde custa mais que errar um comprovante.

---

## 8.9 O mock do MVP

O mock **não** é um `return { tipo: 'RG' }`. Se ele for trivial, nenhum caminho de
erro é testado — e os caminhos de erro são metade do valor desta arquitetura.

Configurável por variável de ambiente / arquivo de cenário:

| Parâmetro | Para testar |
|---|---|
| `latenciaMs` (faixa) | Comportamento sob 5–40 s reais |
| `probabilidadeErro` + categoria | Cada linha da tabela de 8.1 |
| `falharNasPrimeirasN` | Retry que sucede na 3ª (CA4) |
| `latenciaExcedeTimeout` | Caminho de timeout (CA6) |
| `confiancaForcada` | Roteamento para conferência (CA3) |
| `respostaMalformada` | `SCHEMA_INVALIDO` |
| `custoSimuladoMicros` | Contabilidade e teto diário |

**Determinístico por hash de entrada:** o mesmo arquivo produz sempre a mesma
resposta. Sem isso, os testes ficam intermitentes e a suíte perde credibilidade —
e uma suíte em que ninguém confia é pior que nenhuma.

**Contador de chamadas exposto**, para que os testes de deduplicação e
idempotência (CA2, RNF-40/41) possam **provar** que o fornecedor não foi chamado —
que é a afirmação que realmente importa.

---

## 8.10 Trocar de fornecedor: a promessa e o seu limite

**O que a porta garante:** trocar o fornecedor é escrever um adaptador novo e
mudar uma linha de composição. Domínio, aplicação, API e banco não mudam. A
**suíte de contrato da porta** ([15](15-fatia-vertical.md)) roda contra qualquer
adaptador e verifica que ele respeita timeout, categoriza erros corretamente,
valida schema e preenche metadados.

**O que a porta não garante — e seria desonesto prometer** (R-23):

- Prompts são afinados para um modelo específico. Trocar o modelo exige
  **reafinar e revalidar** todos os prompts.
- Capacidades diferem: nem todo fornecedor oferece saída estruturada garantida,
  nem todo um suporta PDF nativamente (alguns exigem conversão para imagem página
  a página).
- Formatos de erro, semântica de limite de taxa e contagem de tokens diferem.
- Qualidade difere, e a única forma de saber é medir sobre documentos reais.

Ou seja: **a porta transforma "reescrever a aplicação" em "reescrever um adaptador
e revalidar os prompts"**. É uma redução enorme de custo — não uma eliminação. A
diferença entre essas duas afirmações é o que separa uma promessa de arquitetura
de um slogan.
