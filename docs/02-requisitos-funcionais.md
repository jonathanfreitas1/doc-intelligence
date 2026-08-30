# 02 — Requisitos funcionais

Cada requisito é escrito de forma verificável. Se não dá para escrever um teste
que o reprove, ele não é um requisito — é uma intenção.

Legenda: **RF-M** = MVP · **RF-E** = evolução futura.

---

## MVP

### Recebimento

**RF-M1 — Receber documento**
O sistema deve aceitar um arquivo por `POST /v1/documentos` (multipart), junto com
metadados opcionais de origem (canal, referência do remetente), e responder
imediatamente com um identificador e o estado inicial, **sem esperar o
processamento**.
*Verificação:* a resposta chega em menos de 1 s para um arquivo de 10 MB, com
estado `RECEBIDO`.

**RF-M2 — Validar o arquivo**
Só são aceitos JPEG, PNG, WebP, HEIC e PDF, determinados pelos **magic bytes** do
conteúdo, não pela extensão nem pelo `Content-Type` declarado. Tamanho máximo de
25 MB (H6). Arquivo vazio ou corrompido é recusado.
*Verificação:* um `.exe` renomeado para `.pdf` recebe `415` e **nada é
persistido** — nem blob, nem linha, nem tarefa.

**RF-M3 — Deduplicar antes de processar**
O hash SHA-256 do conteúdo é calculado no recebimento. Se já existir documento com
o mesmo hash, o sistema **não cria um novo documento e não enfileira novo
processamento**: registra mais um recebimento e devolve o documento existente,
marcado como duplicado.
*Verificação:* enviar o mesmo arquivo 3 vezes produz 1 documento, 3 recebimentos
e exatamente 1 chamada ao extrator.

**RF-M4 — Persistir atomicamente**
O arquivo, o registro do documento e a tarefa de processamento são criados de tal
forma que não é possível existir documento sem tarefa nem tarefa sem documento.
*Verificação:* uma falha injetada após gravar o blob e antes de commitar não deixa
documento órfão no banco.

### Processamento

**RF-M5 — Processar de forma assíncrona**
Um worker independente do processo HTTP consome a fila, e mais de um worker pode
rodar simultaneamente sem processar a mesma tarefa.
*Verificação:* 4 workers e 100 tarefas ⇒ 100 processamentos, zero duplicados.

**RF-M6 — Classificar o tipo do documento**
O sistema deve identificar o tipo entre: identidade, comprovante de residência,
contracheque, carteira de trabalho, laudo, procuração, contrato — e
`DESCONHECIDO` quando não houver correspondência confiável.
*Verificação:* tipo `DESCONHECIDO` sempre vai para conferência, nunca é
auto-aprovado.

**RF-M7 — Extrair os campos daquele tipo**
Para cada tipo há um schema de campos com obrigatórios e opcionais (H2). A
resposta do fornecedor é validada contra o schema; resposta fora do schema é
tratada como falha da tentativa, não como resultado.
*Verificação:* uma resposta com campo faltante ou tipo errado gera tentativa com
`erro_categoria = SCHEMA_INVALIDO` e não vira extração vigente.

**RF-M8 — Registrar confiança**
O resultado deve carregar confiança da classificação e confiança por campo.
*Verificação:* a extração persistida contém ambos.

**RF-M9 — Rotear por confiança**
O documento vai para `AGUARDANDO_CONFERENCIA` se: confiança da classificação
abaixo do limiar do tipo, **ou** qualquer campo obrigatório abaixo do limiar,
**ou** campo obrigatório ausente, **ou** tipo `DESCONHECIDO`. Caso contrário,
`PROCESSADO`. O **motivo** do roteamento é persistido.
*Verificação:* cada uma das quatro condições, isoladamente, produz o estado e o
motivo corretos.

**RF-M10 — Propor nome padronizado**
O nome é gerado por uma função determinística do tipo + campos extraídos + data,
seguindo um template por tipo (H1). Mesma entrada ⇒ mesmo nome, sempre.
*Verificação:* função pura, testada sem banco nem IA; caracteres inválidos de
sistema de arquivos são normalizados; nome nunca fica vazio.

**RF-M11 — Tolerar falha do fornecedor**
Erros transitórios (timeout, 429, 5xx, rede) geram nova tentativa com backoff
exponencial e jitter, até o limite de 3 tentativas. Depois disso, o documento vai
para `FALHA_PERMANENTE` com a categoria do erro registrada.
*Verificação:* mock que falha 2× e sucede na 3ª ⇒ `PROCESSADO` com 3 tentativas
registradas. Mock que sempre falha ⇒ `FALHA_PERMANENTE` com 3 tentativas.

**RF-M12 — Não repetir trabalho já pago**
Antes de chamar o fornecedor, o worker verifica se já existe extração bem-sucedida
para aquela combinação de documento + versão de prompt + versão de modelo. Se
existir, não chama.
*Verificação:* reentrega da mesma tarefa (por lease expirado) não gera segunda
cobrança.

**RF-M13 — Reprocessar sob demanda**
`POST /v1/documentos/{id}/reprocessar` cria uma nova tarefa mesmo para documento
já processado. A extração anterior é preservada; a nova vira a vigente.
*Verificação:* após reprocessar, existem 2 extrações, 1 vigente, e o histórico
mostra as duas versões de prompt.

### Consulta

**RF-M14 — Consultar um documento**
`GET /v1/documentos/{id}` devolve estado, tipo, campos extraídos com confiança,
nome proposto, motivo do roteamento, e o resumo das tentativas (sem o conteúdo do
arquivo).

**RF-M15 — Listar documentos**
`GET /v1/documentos` com filtros por estado, tipo e período, e paginação por
cursor estável sob inserção concorrente.
*Verificação:* percorrer todas as páginas enquanto novos documentos entram não
pula nem repete registro.

**RF-M16 — Obter o arquivo original**
`GET /v1/documentos/{id}/arquivo` devolve o binário original, autenticado, com o
nome proposto no `Content-Disposition`.

### Transversais

**RF-M17 — Autenticar**
Toda rota (exceto `/health`) exige credencial. No MVP, chave de API por consumidor
([ADR-012](adr/ADR-012-autenticacao.md)).

**RF-M18 — Erros padronizados**
Todo erro devolve `{ erro: { codigo, mensagem, correlationId, detalhes? } }`, com
código de negócio estável e documentado. Nunca stack trace, nunca mensagem de
banco.

**RF-M19 — Rastrear cada processamento**
Cada chamada ao fornecedor gera um registro com: fornecedor, modelo, versão do
prompt, hash do prompt, versão do schema, duração, tokens, custo estimado,
resultado e categoria de erro.

**RF-M20 — Registrar auditoria de alteração de dado**
Toda mudança em dado extraído grava quem, quando, de quê para quê. No MVP a única
origem é a própria IA; a estrutura já suporta a correção humana.

**RF-M21 — Não vazar dado pessoal em log**
Logs contêm identificadores, tipos, contagens e confianças. **Nunca** conteúdo de
documento nem valor de campo extraído.
*Verificação:* teste que roda o fluxo completo com valores-sentinela e falha se
qualquer sentinela aparecer na saída de log.

**RF-M22 — Expor saúde**
`GET /health` (o processo está vivo) e `GET /health/pronto` (banco e storage
respondem) — separados, porque servem a decisões diferentes do orquestrador.

---

## Evolução futura

Ordenados por valor esperado, não por facilidade.

| ID | Requisito | Por que não agora |
|---|---|---|
| **RF-E1** | Fila de conferência com reserva por conferente e expiração de reserva | Projetado por completo em [10](10-concorrencia.md); é a próxima fatia, não esta ([Q6](00-hipoteses-e-perguntas.md)). |
| **RF-E2** | Correção de campos pelo conferente, com lock otimista e auditoria | Depende de RF-E1. |
| **RF-E3** | Interface web de conferência | Depende de RF-E2. É onde o ganho de 4 min se confirma ou se perde ([Q2](00-hipoteses-e-perguntas.md)). |
| **RF-E4** | **Amostragem de auditoria** de documentos auto-aprovados | Prioritário. Sem ele, ninguém sabe a taxa real de erro ([Q1](00-hipoteses-e-perguntas.md)). |
| **RF-E5** | Integração com o fornecedor de IA real | Depende de decisão sobre dados sensíveis ([ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md)). |
| **RF-E6** | Deduplicação lógica pós-extração (tipo + identificador + competência) marcando *possível duplicata* sem bloquear | Barato e valioso, mas só faz sentido com extração real e campos validados. |
| **RF-E7** | Deduplicação perceptual (foto refeita do mesmo documento) | Só depois de medir se o caso existe ([Q3](00-hipoteses-e-perguntas.md)). |
| **RF-E8** | Ingestores de WhatsApp e e-mail | Integrações independentes; consomem a mesma API (H3). |
| **RF-E9** | Webhook de conclusão, com assinatura e retry | Polling resolve hoje. |
| **RF-E10** | Reprocessamento em lote por versão de prompt ("rode tudo que usou o prompt v2") | O modelo de dados já permite; falta só o endpoint e o controle de vazão/custo. |
| **RF-E11** | Separação de PDF multi-documento em documentos distintos | Caso real e não citado no enunciado (H6). Muda o modelo de dados (documento ⟶ páginas), então precisa ser decidido, não improvisado. |
| **RF-E12** | Pré-processamento de imagem (deskew, recorte, melhora de contraste) | Só vale se a medição mostrar que foto torta é causa relevante de baixa confiança. Modelos multimodais atuais toleram bem inclinação. |
| **RF-E13** | Política de retenção e expurgo | Sem requisito declarado (H8); as datas necessárias já são gravadas. |
| **RF-E14** | Escrita do arquivo renomeado no GED / pasta de rede | Depende de H12. É um adaptador de saída, cabe na arquitetura sem mudança estrutural. |

### Requisitos que eu decidi **não** propor

Para deixar explícito que a ausência foi escolha:

- **Busca full-text no conteúdo dos documentos.** Ninguém pediu, e indexar
  conteúdo de documento pessoal cria uma superfície de exposição nova.
- **Classificação por regras/heurística como fallback da IA.** Duplicaria a
  lógica de negócio em dois lugares que divergem com o tempo. Se a IA cai, o
  documento espera na fila — que é exatamente o que o processo manual já faz hoje.
- **Fila de prioridade por canal** (presencial na frente porque o cliente está
  esperando). É uma boa ideia e um requisito de negócio real, mas **não foi
  pedido**. Registrado aqui como sugestão, com a nota de que o modelo de dados
  reserva o campo `prioridade` para viabilizá-lo sem migração.
