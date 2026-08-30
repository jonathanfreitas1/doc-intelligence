# Prompts do modelo de extração

Estes arquivos **são regra de negócio**, não configuração. Eles determinam
quais campos existem, como são normalizados e o que fazer com campo ilegível —
mudar um prompt muda o comportamento do sistema tanto quanto mudar um `if`.

Por isso vivem aqui, versionados no repositório: passam por *pull request*, têm
diff legível, têm histórico, e sobem no mesmo deploy que o schema Zod que valida
a resposta. Em banco, prompt e schema podem divergir, e a descoberta desse
desencontro é uma noite de plantão. Ver
[ADR-006](../docs/adr/ADR-006-prompts-versionados.md).

## Convenção

```
prompts/{tipo}/v{n}.md
```

- O identificador gravado em cada tentativa é `{tipo}@v{n}`.
- O **hash SHA-256** do conteúdo também é gravado. O id diz o que achamos que
  rodou; o hash diz o que rodou de fato — e é ele que pega a edição feita sem
  subir o número da versão (RNF-69).
- Qual versão está em uso é decidido em
  [`src/infrastructure/extrator/catalogo-de-prompts.ts`](../src/infrastructure/extrator/catalogo-de-prompts.ts).
  O índice vive em `src/` porque `rootDir` é `src/` — divergência D-003.

## Como mudar um prompt

**Crie `v{n+1}.md`. Não edite a versão em uso.** Extrações antigas apontam para
o hash do arquivo como ele era; editá-lo em lugar torna o histórico mentiroso.

Depois de ativar a nova versão, os documentos processados com a anterior podem
ser reprocessados seletivamente — a consulta é por `prompt_id` na tabela de
tentativas (RNF-39).

## Nota sobre o MVP

O MVP roda com `ExtratorMock`, que não envia estes textos a lugar nenhum: ele
apenas **reporta** qual prompt teria usado, com id e hash reais. É deliberado —
a rastreabilidade precisa estar exercitada antes de existir um fornecedor de
verdade, senão ela só é testada em produção.
