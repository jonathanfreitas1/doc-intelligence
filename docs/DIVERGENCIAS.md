# Divergências entre especificação e implementação

Regra do projeto: **a especificação não é alterada em silêncio durante a
implementação.** Quando a realidade do código exigir divergir do que está em
`docs/`, a divergência é registrada aqui — com o que a especificação dizia, o que
foi feito, e por quê.

Se a divergência for grande o bastante para mudar uma decisão, ela vira um **ADR
novo** que substitui o anterior ([adr/README.md](adr/README.md)), e esta tabela
aponta para ele.

## Registro

### D-001 · Composition root em `src/composicao/` — 2026-08-30

**Especificação dizia:** [`05-arquitetura.md`](05-arquitetura.md) §5.2 descreve
cinco camadas — `domain`, `ports`, `application`, `infrastructure`,
`interfaces/http` — e não menciona onde as portas encontram seus adaptadores.

**O que foi implementado:** uma sexta pasta, `src/composicao/`, isenta das
regras de fronteira no lint.

**Por quê:** alguém precisa importar tudo para ligar as peças, e esse alguém não
pode ser nenhuma das cinco camadas sem furar a própria regra que o ADR-003
estabelece. Concentrar a violação necessária em uma pasta explícita, e nomeá-la,
é melhor que espalhá-la por `interfaces/` ou `infrastructure/`.

**Efeito:** nenhum requisito muda. [ADR-003](adr/ADR-003-hexagonal-parcial.md)
continua válido; o composition root é o complemento padrão do padrão, não uma
exceção a ele.

**Encaminhamento:** aceito como está. Se a especificação for revisada, `§5.2`
ganha a pasta no diagrama.

---

### D-002 · Node 24 em vez de Node 22 — 2026-08-30

**Especificação dizia:** [ADR-013](adr/ADR-013-stack.md) fixa "Node 22 +
TypeScript".

**O que foi implementado:** Node 24.9.0, registrado em `.nvmrc`.

**Por quê:** a máquina de desenvolvimento tinha Node 16 como padrão (fora de
suporte desde 2023) e, entre as versões já instaladas via nvm, a 24 era a mais
recente com suporte ativo. Instalar a 22 só para casar com o texto seria
cerimônia: nada no projeto depende de uma diferença entre 22 e 24.

**Efeito:** `package.json` declara `engines.node >= 22`, então quem tiver 22
continua rodando. Nenhum requisito muda.

**Encaminhamento:** aceito. O ADR-013 não será editado — a decisão registrada
foi "uma versão LTS recente do Node", e o número específico é detalhe de
ambiente, não de arquitetura.

---

### D-003 · Prompts do modelo: índice em `src/`, textos em `prompts/` — 2026-08-30

**Especificação dizia:** [ADR-006](adr/ADR-006-prompts-versionados.md) prevê a
estrutura `prompts/{tipo}/v{n}.md` mais um `prompts/indice.ts` na raiz.

**O que será implementado:** os `.md` continuam em `prompts/`, como previsto;
o índice vira `src/infrastructure/extrator/catalogo-de-prompts.ts`.

**Por quê:** `rootDir` é `src/`, e um `.ts` fora dali quebra a emissão. Mover
os `.md` para dentro de `src/` seria pior: o ponto do ADR-006 é que prompt é
regra de negócio revisada em pull request, e enterrá-lo na árvore de código o
esconde de quem revisa.

**Efeito:** nenhum requisito muda. A propriedade que o ADR-006 protege —
prompt versionado, com diff legível, subindo junto com o schema que o valida —
é preservada integralmente.

**Encaminhamento:** aceito. Implementação na etapa 7 do plano.

---

### D-004 · Sétima porta: `GeradorDeId` — 2026-08-30

**Especificação dizia:** [`05-arquitetura.md`](05-arquitetura.md) §5.2 lista
seis portas: `DocumentoRepositorio`, `ArmazenamentoDeArquivos`,
`FilaDeTrabalho`, `ExtratorDeDocumento`, `Relogio` e `Registrador`.

**O que foi implementado:** uma sétima, `GeradorDeId`.

**Por quê:** identificadores são gerados com ULID, que é não-determinístico — a
mesma razão pela qual `Relogio` já era porta. Sem ela, ou o caso de uso importa
`ulid` direto (e deixa de ser testável de forma determinística), ou o id sobe
até a borda HTTP só para ser injetado, o que espalha a decisão.

O critério do [ADR-003](adr/ADR-003-hexagonal-parcial.md) para criar porta é
"duas implementações previstas **ou** a dependência torna o teste impossível".
Este caso é o segundo, e é exatamente o mesmo do `Relogio` — que a
especificação já aceitava.

**Efeito:** nenhum requisito muda; uma interface de um método a mais.

**Encaminhamento:** aceito. Se a especificação for revisada, `§5.2` passa a
listar sete portas.

## Modelo de entrada

```
### D-001 · <título curto> — AAAA-MM-DD

**Especificação dizia:** <trecho, com link para o documento e a seção>
**O que foi implementado:** <o que de fato existe no código>
**Por quê:** <a razão — o que só ficou visível ao implementar>
**Efeito:** <requisitos, critérios de aceite ou ADRs afetados>
**Encaminhamento:** <especificação atualizada / ADR sucessor criado / aceito como está>
```
