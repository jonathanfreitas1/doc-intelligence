# 12 — Segurança e privacidade

O enunciado pede para não inventar requisitos legais específicos sem
justificativa. Então a estrutura aqui é: **controles técnicos** (que eu posso
justificar por engenharia) separados de **obrigações jurídicas** (que eu nomeio,
com a hipótese que as sustenta, e marco como pendência de quem tem competência
para decidir).

---

## 12.1 O que estamos protegendo

| Ativo | Onde vive | Sensibilidade |
|---|---|---|
| Binário do documento | Armazenamento de blobs | Alta — RG, contracheque, laudo |
| Campos extraídos | `extracao.campos` (JSONB) | Alta — CPF, endereço, renda, saúde |
| Antes/depois de correções | `evento_auditoria` | Alta — pelo mesmo motivo |
| Metadados (tipo, datas, confiança) | Colunas | Média — revelam que fulano mandou laudo |
| Nome original do arquivo | `documento.nome_original` | **Média — frequentemente contém o nome da pessoa** |
| Chaves de API | Ambiente | Alta |

O quinto item é o mais esquecido. `laudo-joao-da-silva-hiv.pdf` é dado sensível
dentro de um campo que ninguém trata como sensível — e que vai parar em log se
ninguém proibir. Por isso ele é explicitamente excluído do log (RNF-24).

E vale nomear o que a lista deixa claro: **o maior risco não é vazamento de banco.
É que o sistema, funcionando exatamente como projetado, envia dado sensível para
fora da organização, continuamente, por desenho.**
([ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md))

---

## 12.2 Controles do MVP

O critério de corte: entra no MVP o que é **decisão de projeto** — caro ou
impossível de retroagir. Fica para produção o que é **infraestrutura ou
contrato** — normalmente adicionável depois sem mudar o código.

### Autenticação e autorização

| Controle | Como |
|---|---|
| Toda rota autenticada, exceto `/health` | Chave de API em `Authorization: Bearer` |
| Chaves com identidade | Cada consumidor tem a sua; toda ação registra qual foi usada |
| Comparação em tempo constante | Comparar chave com `===` vaza informação por tempo |
| Chaves apenas por ambiente | Nunca no repositório; `.env.example` sem valores |
| Papéis mínimos | `servico` (enviar, consultar) e `admin` (reprocessar) |

Chave de API é suficiente **porque** o consumidor do MVP é sistema, não pessoa
(H3, H11). Quando houver pessoas — na conferência — é preciso identidade real, e
aí a decisão muda ([ADR-012](adr/ADR-012-autenticacao.md)).

### Validação de entrada

| Controle | Por quê |
|---|---|
| Tipo por **magic bytes** | Extensão e `Content-Type` são declarações do cliente, e o enunciado diz que a origem não valida nada (F-11) |
| Lista branca de tipos | Bloqueio é sempre incompleto |
| Limite de 25 MB **durante o streaming** | Ler 2 GB para depois recusar é a negação de serviço mais fácil que existe |
| Rejeitar arquivo vazio | |
| Validação de esquema em todo corpo e query | Zod, na borda |
| Limite de taxa por chave | Proteção contra laço acidental de um cliente |

### Armazenamento

| Controle | Por quê |
|---|---|
| Chave de armazenamento gerada (UUID) | Nome do usuário **nunca** compõe caminho — é a defesa contra travessia de diretório (RNF-16) |
| Blobs fora de qualquer diretório servido | Um arquivo enviado nunca pode ser servido como conteúdo estático |
| Extensão derivada do tipo **detectado** | Não do declarado |
| PDF não é renderizado no servidor | Elimina no MVP a superfície de PDF com conteúdo ativo. **Se um dia houver render (miniatura, OCR), precisa de sandbox** — registrado |

### Privacidade

| Controle | Por quê |
|---|---|
| **Nenhum dado pessoal em log, com teste automatizado** | O controle que eu mais defendo. Sem teste, a regra dura até a primeira depuração apressada (RF-M21, CA11) |
| Nada de dado pessoal em URL, query ou chave de idempotência | URLs vão para log de proxy, histórico e referenciador |
| Minimização no envio ao fornecedor | Vai o documento, não o cadastro do cliente |
| Listagem não devolve campos extraídos | Um `GET /documentos` não pode virar exportação em massa de dado pessoal |
| Estrutura para tipos proibidos de sair | RNF-27 — a lista existe e é respeitada; o conteúdo dela é decisão do escritório |

### Erros

Nunca stack trace, nunca mensagem de banco, nunca eco da entrada na resposta.
Formato único com código estável e `correlationId` ([06](06-api.md)) — o
`correlationId` é o que permite investigar sem contar nada ao cliente.

---

## 12.3 Necessário em produção

Nada aqui é "melhoria opcional" — é o que falta para o sistema ser aceitável em
produção com dado sensível. Está fora do MVP porque é infraestrutura ou contrato,
não desenho.

| # | Controle | Por que não no MVP |
|---|---|---|
| **P1** | **TLS obrigatório** | Terminado no ingress. Não é código de aplicação. |
| **P2** | **Criptografia em repouso dos blobs** (SSE-KMS ou volume cifrado) | Configuração de infraestrutura. A porta de armazenamento não muda. |
| **P3** | **Criptografia dos campos sensíveis no banco** | Muda consulta e chaveamento. Precisa de decisão sobre gestão de chaves — e uma decisão errada aqui é pior que não ter. |
| **P4** | **Registro permanente de acesso a documento** (quem baixou o quê) | ⚠️ **A maior lacuna do MVP.** Para dado sensível, saber quem acessou costuma importar mais que impedir o acesso. Barato de adicionar; fica de fora só porque não há usuários pessoa no MVP. |
| **P5** | **OIDC/SSO com identidade de pessoa** | Depende da conferência humana existir. |
| **P6** | **Retenção e expurgo** | H8: não há requisito declarado. As datas necessárias já são gravadas, então o expurgo é implementável sem migração. |
| **P7** | **Backup com restauração testada** | Backup não testado não é backup. Infraestrutura. |
| **P8** | **Rotação de chaves de API** | Operação. |
| **P9** | **Varredura de dependências no CI** | Trivial de adicionar; fica fora só por foco. |
| **P10** | **Contrato de tratamento de dados com o fornecedor de IA** | **Não é técnico.** [ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md). |
| **P11** | **Segregação de ambientes** (dado real nunca em desenvolvimento) | Óbvio e frequentemente violado. Merece estar escrito. |

---

## 12.4 O regime legal — o que eu afirmo e o que eu não afirmo

**Afirmo, com a hipótese explícita (H7):** o escritório é brasileiro, portanto a
LGPD (Lei 13.709/2018) se aplica ao tratamento desses dados; e laudos médicos são
dados sobre saúde, que a lei classifica como **dado pessoal sensível** (art. 11),
com regime mais restritivo que o de dado comum.

**Não afirmo, porque não tenho competência nem informação:**

- qual base legal ampara cada tratamento (provavelmente execução de contrato e/ou
  exercício regular de direito em processo, mas isso é análise jurídica);
- se é necessário consentimento específico para enviar dado de saúde a um
  operador estrangeiro;
- prazo de retenção — que costuma vir de obrigação profissional do escritório, não
  da lei de proteção de dados;
- se é necessário relatório de impacto;
- se o fornecedor de IA se qualifica como operador e o que o contrato precisa
  conter.

**O que eu faço com isso, como engenheiro:** projeto os controles que qualquer
regime exigiria — minimização, registro de acesso, retenção configurável,
segregação, capacidade de exclusão, rastreabilidade de quem tocou o quê — e deixo
as decisões jurídicas explicitamente marcadas como pendências com dono. Inventar
o requisito seria pior que não tê-lo: criaria falsa sensação de conformidade.

---

## 12.5 A decisão que engenharia não resolve

O produto, por desenho, **transfere RG, contracheque e laudo médico para um
fornecedor terceiro, todo dia, em volume**. Nenhum controle técnico deste
documento muda isso — é a premissa do enunciado (F-13, H10).

O que a arquitetura pode oferecer:

1. **Tornar a transferência visível e contável** — cada envio é uma linha em
   `tentativa_processamento`. Não é uma prática difusa; é um número.
2. **Tornar a transferência restringível** — a lista de tipos proibidos de sair
   (RNF-27) existe no MVP. Se laudo não puder sair, ele vai direto para
   conferência humana, sem nunca tocar o fornecedor. **É barato agora e caro
   depois**, e por isso está no MVP mesmo sem requisito.
3. **Tornar a decisão explícita** —
   [ADR-015](adr/ADR-015-dados-sensiveis-terceiro.md) registra a decisão, as
   condições que a sustentam e o que precisa ser verificado com o fornecedor.

O que a arquitetura **não** pode fazer: decidir. Isso tem dono, e o dono não é o
time de engenharia.
