# 11 — Observabilidade

Critério de suficiência adotado: **dado um `id` de documento e uma reclamação
("esse CPF está errado"), consigo reconstruir tudo o que aconteceu com ele sem
adivinhar?** Se sim, a observabilidade é suficiente. Se não, falta dado.

---

## 11.1 Três destinos, três propósitos

| Destino | O que vai | Vida | Contém dado pessoal? |
|---|---|---|---|
| **Log estruturado** (stdout) | Eventos operacionais | Dias | ❌ **Nunca** |
| **Tabelas** (`tentativa`, `extracao`) | Custo, latência, versões, resultado | Permanente | Parcialmente (a extração, por definição) |
| **`evento_auditoria`** | Quem fez o quê | Permanente | Sim, em correções |

A separação não é organização — é privacidade. Log vai para ferramenta externa,
é copiado, indexado e visto por muita gente. Por isso ele é o destino onde a
regra é absoluta: **nenhum dado pessoal, nunca** (RNF-24).

E a separação é também de confiabilidade: custo e latência **não podem** morar só
no log, porque log é descartável e custo é dado de negócio. Uma pergunta como
"quanto gastamos com o prompt v2?" precisa de `SELECT`, não de busca em texto.

---

## 11.2 O correlation id

Um identificador nasce na requisição HTTP (ou é aceito do header
`X-Correlation-Id`), é gravado em `tarefa.correlation_id`, e o worker o retoma ao
reivindicar a tarefa. **Atravessa a fronteira assíncrona.**

Sem isso, o log da API e o log do worker são dois universos, e "o que aconteceu
com o upload das 9h04?" não tem resposta. É a peça mais barata e mais decisiva da
observabilidade deste desenho.

Ele também volta na resposta HTTP e no corpo de erro ([06](06-api.md)) — para que
um atendente possa dizer "deu erro, o código é X" e alguém consiga achar.

---

## 11.3 O catálogo de eventos

Nomes fechados (não texto livre), em `nivel · evento · campos`. Todo evento
carrega `correlationId` e `documentoId` quando aplicável.

### Recebimento

| Evento | Nível | Campos além dos padrão |
|---|---|---|
| `documento.recebido` | info | `mimeType`, `tamanhoBytes`, `canal`, `hashPrefixo` (12 chars) |
| `documento.duplicata_detectada` | info | `documentoOriginalId`, `totalRecebimentos` |
| `documento.rejeitado` | warn | `motivo` (`TIPO`, `TAMANHO`, `VAZIO`), `mimeDetectado` |
| `documento.persistido` | debug | `duracaoMs` |

Note: **`hashPrefixo`, não o hash inteiro.** 12 caracteres bastam para correlacionar
em investigação e não permitem reconstruir nada. E **nunca** o `nome_original` —
ele costuma conter o nome da pessoa (F-10).

### Fila

| Evento | Nível | Campos |
|---|---|---|
| `tarefa.enfileirada` | debug | `tarefaId` |
| `tarefa.reivindicada` | debug | `tarefaId`, `worker`, `tentativa` |
| `tarefa.reagendada` | warn | `tentativa`, `proximaEm`, `motivo` |
| `tarefa.orfa_recuperada` | warn | `tarefaId`, `workerAnterior`, `reservadaAte` |
| `fila.profundidade` | info | `pendentes`, `emExecucao`, `idadeMaisAntigaSegundos` — emitido a cada 30 s |

`fila.profundidade` é o que transforma "está lento" em número, e é o alarme mais
útil do sistema: profundidade crescendo significa que a vazão não acompanha a
chegada (F-15).

### Processamento

| Evento | Nível | Campos |
|---|---|---|
| `processamento.iniciado` | info | `tarefaId`, `tentativa` |
| `provedor.chamada_iniciada` | info | `etapa`, `fornecedor`, `modelo`, `promptId`, `promptHash`, `tentativaId` |
| `provedor.chamada_concluida` | info | + `duracaoMs`, `tokensEntrada`, `tokensSaida`, `custoMicros` |
| `provedor.chamada_erro` | error | + `erroCategoria`, `httpStatus`, `erroDetalhe` |
| `provedor.timeout` | error | + `prazoMs`, `duracaoMs` |
| `provedor.retry_agendado` | warn | `tentativa`, `atrasoMs`, `erroCategoria` |
| `provedor.schema_invalido` | error | `caminhosComErro` (**os caminhos, nunca os valores**) |
| `processamento.concluido` | info | `tipo`, `confiancaClassificacao`, `confiancaMinimaCampo`, `destino`, `duracaoTotalMs`, `tentativas` |
| `processamento.falha_permanente` | error | `erroCategoria`, `tentativas` |
| `documento.roteado_conferencia` | info | `motivo`, `camposEmDuvida` (**nomes de campo, nunca valores**) |
| `custo.teto_diario_atingido` | error | `gastoMicros`, `tetoMicros` |

Duas notas de privacidade que costumam ser esquecidas: `provedor.schema_invalido`
loga **caminhos** (`campos.cpf`), não valores; e `camposEmDuvida` loga **nomes**
de campo, não conteúdo.

Um `provedor.timeout` distinto de `chamada_erro` porque o timeout é o único erro
que **pode ter sido cobrado mesmo sem resposta** ([08](08-processamento-ia.md)) —
ele merece ser contado separadamente.

### Consulta e correção

| Evento | Nível | Campos |
|---|---|---|
| `documento.consultado` | debug | `consumidor` |
| `documento.arquivo_baixado` | **info** | `consumidor` — em produção, isto vira registro permanente (RNF-23) |
| `documento.reprocessamento_solicitado` | info | `solicitante`, `motivo` |
| `conferencia.item_reservado` | info | `usuario`, `reservadoAte` |
| `conferencia.reserva_expirada` | warn | `usuario` |
| `extracao.corrigida` | info | `usuario`, `camposAlterados` (**nomes**), `versaoAnterior`, `versaoNova`, `tempoConferenciaMs` |

`extracao.corrigida` loga **quais campos** mudaram, nunca **para quê**. O valor
novo está em `evento_auditoria`, que é o lugar apropriado para dado pessoal.

---

## 11.4 O que o enunciado pediu, item por item

| Pedido | Onde está |
|---|---|
| documento recebido | `documento.recebido` + `recebimento` (tabela) |
| processamento iniciado | `processamento.iniciado` + `tentativa.iniciada_em` |
| processamento concluído | `processamento.concluido` + `tentativa.concluida_em` |
| erro do provedor | `provedor.chamada_erro` + `tentativa.erro_categoria` (**enum, consultável**) |
| timeout | `provedor.timeout` + `erro_categoria = TIMEOUT` |
| retry | `provedor.retry_agendado` + `tarefa.tentativas` + uma linha de `tentativa` por chamada |
| resultado produzido | `extracao` (tabela, versionada) |
| versão do modelo | `tentativa.modelo_solicitado` **e** `modelo_reportado` |
| versão do prompt | `tentativa.prompt_id` **e** `prompt_hash` |
| usuário que corrigiu | `extracao.criada_por` + `evento_auditoria` com antes/depois |

Todos têm destino **em tabela**, não só em log. Deliberado: log expira; estas
perguntas são feitas meses depois.

---

## 11.5 Perguntas respondíveis por SQL, sem ferramenta nenhuma

Este é o teste real da observabilidade — se as perguntas abaixo precisam de uma
plataforma de logs para serem respondidas, o modelo de dados está errado.

- Quanto gastamos ontem, por modelo e por versão de prompt?
- Qual a latência p95 do fornecedor na última hora, por etapa?
- Qual a taxa de erro por categoria hoje?
- Quantos documentos foram para conferência, e por qual motivo?
- **Qual a taxa de auto-aprovação?** (a métrica do produto)
- Quais documentos rodaram com `contracheque@v2` — e que precisam reprocessar
  depois de corrigir o prompt?
- Quantas duplicatas foram detectadas, por canal?
- Há tentativas `EM_ANDAMENTO` há mais de 10 minutos? (processos mortos)
- Qual a idade do item mais antigo na fila?
- **Quantos documentos auto-aprovados foram depois corrigidos por um humano?**
  (a taxa de erro real — [Q1](00-hipoteses-e-perguntas.md), R-17)

A última só é respondível porque as extrações são imutáveis e versionadas
([ADR-008](adr/ADR-008-extracoes-imutaveis.md)). Se a correção humana
sobrescrevesse a da IA, essa pergunta — que é a mais importante do produto — seria
para sempre irrespondível.

---

## 11.6 Higiene de log

1. **Lista de permissão, não de bloqueio.** Cada evento declara os campos que
   emite. Um objeto inteiro nunca é despejado no log — é assim que dado pessoal
   vaza: alguém loga `documento` completo em uma depuração e o commit passa.
2. **Redação no logger** (recurso do Pino) como segunda camada, para chaves
   conhecidas (`cpf`, `campos`, `valor`, `nomeOriginal`).
3. **Teste automatizado** (RF-M21, CA11): o fluxo completo roda com
   valores-sentinela e a suíte falha se qualquer sentinela aparecer na saída de
   log. É o único controle que sobrevive à pressa de uma sexta-feira.
4. **Erro do fornecedor é truncado** antes de logar — mensagens de erro às vezes
   ecoam trechos da entrada.
5. Nível por ambiente: `debug` em desenvolvimento, `info` em produção.

---

## 11.7 Fora do MVP

| Item | Por quê |
|---|---|
| Métricas Prometheus / OTel | Os números existem em SQL. Exportador é infraestrutura de produção, não requisito de arquitetura. Gatilho: quando existir um painel para consumi-los. |
| Tracing distribuído | Dois processos e uma chamada externa. O correlation id já dá a trilha; um trace daria a mesma informação com muito mais aparato. Gatilho: um terceiro serviço. |
| Alertas | Precisam de destino (quem é acordado?) e de limiar calibrado com operação real. Definir agora seria adivinhar. Os três primeiros candidatos, quando houver: profundidade de fila crescente, taxa de erro do fornecedor, gasto diário. |
| Painel operacional | Consulta SQL resolve enquanto houver um desenvolvedor. Quando o atendimento precisar olhar sozinho, vira produto. |

Em todos os casos, o dado **já existe** — falta só a apresentação. Essa é a
diferença entre adiar por escopo e adiar deixando um buraco.
