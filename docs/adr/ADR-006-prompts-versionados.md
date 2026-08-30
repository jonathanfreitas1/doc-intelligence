# ADR-006 — Prompts versionados em arquivos no repositório

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟡 média

## Contexto

Fato F-06: *"os prompts mudarão diversas vezes ao longo do primeiro ano"*.

Um prompt de extração **é regra de negócio**. Ele determina quais campos existem,
como são normalizados (data em ISO? CPF com pontuação?) e o que fazer com campo
ilegível. Mudar um prompt muda o comportamento do sistema tanto quanto mudar um
`if`.

E, criticamente: o prompt e o **schema Zod que valida a resposta** precisam
concordar. Se divergirem, toda extração falha com `SCHEMA_INVALIDO`.

## Decisão

Prompts em arquivos versionados no repositório:

```
prompts/
  classificacao/v1.md  v2.md  v3.md
  identidade/v1.md
  contracheque/v1.md  v2.md
  …
prompts/indice.ts        ← qual versão está em uso por tipo
```

- Identificador `{tipo}@v{n}`, gravado em cada tentativa.
- **Hash SHA-256 do conteúdo** gravado junto (RNF-69).
- Carregados e hasheados no boot; arquivo faltando **derruba o processo na
  inicialização**, não na primeira requisição do pico.
- Versão do schema de saída é campo separado (RNF-71).

## Alternativas consideradas

**A. Prompt embutido no código** (string dentro do adaptador).
*A favor:* zero infraestrutura.
*Contra:* diff ilegível, texto longo poluindo código, e nenhuma noção de versão —
"qual prompt rodou em março?" fica sem resposta.

**B. Arquivos versionados no repositório.** ✅

**C. Prompts em tabela do banco, editáveis por interface.**
*A favor:* muda sem deploy; permite que não-desenvolvedor ajuste; permite teste
A/B por porcentagem.
*Contra:* prompt passa a mudar **sem revisão de código**; pode divergir do schema
que a aplicação valida (e essa divergência só aparece em produção, no primeiro
documento); precisa de tela de edição, controle de acesso e histórico — todo um
subproduto; e ambientes ficam com prompts diferentes, tornando bug irreproduzível.

**D. Serviço externo de gestão de prompts.**
*Contra:* dependência externa nova, custo, e mais um serviço que pode cair no
caminho crítico. Para sete prompts, é desproporcional.

## Alternativa escolhida

**B.**

## Justificativa

1. **Prompt é regra de negócio, então merece o mesmo rigor do código:** *pull
   request*, revisão, histórico, `git blame`, reversão por `git revert`.
2. **Prompt e schema sobem juntos.** Este é o argumento mais forte. Eles precisam
   concordar, e num deploy atômico é impossível ficarem dessincronizados. Em banco,
   é uma questão de tempo.
3. **Reprodutibilidade.** Dado um `prompt_id` e um `prompt_hash`, o texto exato é
   recuperável do histórico do repositório — para sempre.
4. **Ambientes idênticos.** O que roda em desenvolvimento é o que roda em
   produção.
5. **O hash pega a edição sem bump de versão.** Alguém editar `v3.md` no lugar de
   criar `v4.md` é o erro humano mais provável aqui, e o hash o torna detectável
   *a posteriori* — nas tentativas antigas o hash é outro.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| **Mudar prompt exige deploy** | O custo real. Aceitável enquanto a equipe for de desenvolvedores e o deploy for barato. Se prompts mudarem semanalmente e o deploy for caro, esta decisão precisa ser revista |
| Não-desenvolvedor não consegue ajustar | **É intencional no MVP**: hoje ninguém tem essa responsabilidade formal (H3, [07](../07-modelo-de-dados.md)) |
| Sem teste A/B de prompt | Fora de escopo. Comparação entre versões é possível *post hoc*, comparando extrações por `prompt_id` |
| Prompts longos no repositório | São arquivos `.md`, legíveis e revisáveis. É uma vantagem |

## Caminho de migração, se a decisão mudar

Quando existir um responsável não-desenvolvedor formal por prompts, migra-se para
uma tabela `prompt (id, tipo, versao, conteudo, hash, ativo_de, ativo_ate)`, com
os arquivos como *seed* inicial. **O modelo de dados não muda** — `prompt_id` e
`prompt_hash` já são as chaves certas nos dois mundos.

**Condição inegociável na migração:** a validação de compatibilidade entre prompt
e schema precisa acontecer **antes** de ativar a nova versão, não no primeiro
documento que chegar.
