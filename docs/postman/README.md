# Coleção do Postman

Exercita a fatia vertical inteira pela API, com testes automáticos em cada
requisição. Serve tanto para conferir o comportamento à mão quanto para rodar
tudo de uma vez no Collection Runner.

## Importar

No Postman: **Import** → arraste os dois arquivos.

- `doc-intelligence.postman_collection.json` — a coleção
- `local.postman_environment.json` — `baseUrl` e a chave de API

Selecione o ambiente **DOC Intelligence — local** no canto superior direito.

### Preencha a chave

A variável `chave` vem **vazia de propósito**, e você precisa preenchê-la:
*Environments* → *DOC Intelligence — local* → campo `chave` → cole o valor de
`CHAVES_DE_API` no seu `.env` (por padrão, `troque-esta-chave-local`).

Ela é um campo do tipo *secret*, então o Postman a esconde depois de salva.

**Por que não vem preenchida:** um arquivo de ambiente do Postman com um campo
`secret` já com valor é exatamente o formato em que credenciais reais vazam para
repositórios — a ponto de o próprio Postman avisar ao importar. Aqui seria só um
placeholder inofensivo, mas versionar o padrão ensina o hábito errado, e este
projeto tem um capítulo inteiro sobre não deixar dado onde não deveria
([12-seguranca-e-privacidade.md](../12-seguranca-e-privacidade.md)).

## Antes de rodar

Dois processos precisam estar no ar. Em terminais separados:

```bash
cd ~/projetos/doc-intelligence && nvm use && docker compose up -d && npm run dev:api
```

```bash
cd ~/projetos/doc-intelligence && nvm use && npx tsx src/worker/principal.ts
```

⚠️ **O `nvm use` não é opcional.** O `node` padrão do sistema é antigo demais
para o projeto, e sem ele nada sobe.

## Os arquivos para enviar

O Postman **não importa caminhos de arquivo** — por segurança, ele exige que
você selecione manualmente. Em cada requisição que envia documento, clique no
campo `arquivo` (aba *Body* → *form-data*) e escolha um.

Há documentos fictícios prontos em `~/documentos-de-teste`, gerados sem nenhum
dado real:

| Arquivo | Para quê |
|---|---|
| `IMG_20260830_091233.jpg` | envio normal |
| `WhatsApp Image 2026-08-30 at 11.16.32.jpeg` | nome como chega do WhatsApp (fato b) |
| `scan0001.pdf` | PDF, para ver que não é só imagem |
| `boleto.pdf` | **executável disfarçado** — deve receber 415 |
| `vazio.jpg` | zero bytes — deve receber 400 |
| `corrompido.jpg` | sem assinatura reconhecível — deve receber 415 |

Se a pasta não existir, gere de novo com o script em `scripts/`.

## Ordem sugerida

As pastas estão numeradas e encadeiam sozinhas: o `id` do documento enviado é
guardado em variável de coleção e reutilizado nas requisições seguintes.

1. **Saúde** — as duas rotas abertas, e por que são duas
2. **Autenticação** — 401 sem credencial e com credencial inválida
3. **Receber e processar** — envio, e o polling até o worker terminar
4. **Deduplicação** — o mesmo arquivo de novo: 200 com `duplicado: true`
5. **Recusas** — executável disfarçado, vazio, canal inválido, 404
6. **Listagem** — paginação por cursor e filtros
7. **Arquivo e reprocessamento** — download e nova rodada

A requisição de polling (pasta 3) se repete sozinha até 15 vezes, esperando o
worker. Se ela esgotar, o worker provavelmente não está rodando.

## Rodando tudo de uma vez

**Runner** → selecione a coleção → *Run*.

Só há um obstáculo: os campos de arquivo. Selecione-os manualmente antes de
rodar (o Postman guarda a escolha) ou rode a pasta 3 em diante à mão.

## Vendo os cenários de erro do dublê

O extrator dublê tem oito cenários. Mude `CENARIO_DO_MOCK` no `.env`, reinicie o
**worker** e envie um arquivo **diferente** — o mesmo cairia na deduplicação e
não seria processado de novo.

| Cenário | O que a consulta vai mostrar |
|---|---|
| `baixa-confianca` | `AGUARDANDO_CONFERENCIA` com o motivo do roteamento |
| `falha-transitoria` | falha duas vezes com backoff e sucede na terceira |
| `timeout` | tentativa com categoria `TIMEOUT` |
| `recusa` | vai para conferência **sem** retry |
| `sucesso-lento` | dá tempo de ver o documento em `RECEBIDO` antes de processar |

O último é o melhor para demonstrar: com `sucesso-rapido`, tudo termina antes
de você conseguir consultar, e o ponto do processamento assíncrono não aparece.

## O que a coleção não cobre

A fila de conferência humana, porque ela não foi implementada — está projetada
em [ADR-010](../adr/ADR-010-fila-conferencia-reserva.md) e em
[10-concorrencia.md](../10-concorrencia.md), sem código.
