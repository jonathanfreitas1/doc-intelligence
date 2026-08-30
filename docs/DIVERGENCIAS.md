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

---

### D-005 · Prisma 7 exige `prisma.config.ts` e adaptador de driver — 2026-08-30

**Especificação dizia:** [ADR-013](adr/ADR-013-stack.md) escolhe Prisma sem
fixar versão, e descreve o uso convencional — conexão declarada no
`schema.prisma` via `env("DATABASE_URL")`.

**O que foi implementado:** o Prisma 7 removeu `url` do bloco `datasource`. A
conexão passou para um `prisma.config.ts` na raiz, e o cliente em tempo de
execução recebe um adaptador de driver (`@prisma/adapter-pg` + `pg`), em vez de
abrir a conexão sozinho.

**Por quê:** não foi escolha — é o contrato da versão major instalada. Fixar
Prisma 6 para casar com o texto seria trocar uma dependência atual por uma
antiga apenas para evitar reescrever um parágrafo.

**Efeito:** duas dependências novas (`@prisma/adapter-pg`, `pg`) e um arquivo
de configuração. Nenhum requisito muda. A observação do ADR-013 sobre o Prisma
não expressar `FOR UPDATE SKIP LOCKED` continua valendo, e agora vale também
para `ON CONFLICT DO NOTHING` — ambos ficam em SQL cru, isolados no adaptador.

**Efeito colateral registrado:** o Prisma 7 também não carrega `.env`
automaticamente. Resolvido com `process.loadEnvFile`, nativo do Node, sem
acrescentar dependência.

**Encaminhamento:** aceito. O ADR-013 permanece válido na decisão (Prisma pelas
migrações maduras); apenas o detalhe de configuração mudou.

---

### D-006 · Suítes de teste separadas por necessidade de infraestrutura — 2026-08-30

**Especificação dizia:** [`15-fatia-vertical.md`](15-fatia-vertical.md) §15.8
lista as categorias de teste, e a AGENTS.md §6 afirma que "a suíte roda sem
rede e sem credencial".

**O que foi implementado:** duas suítes com configurações separadas —
`npm test` (unitários, sem banco) e `npm run test:integracao` (PostgreSQL
real). `npm run verificar` roda as duas.

**Por quê:** as duas afirmações acima só podem ser verdadeiras ao mesmo tempo
se as suítes forem distintas. Misturá-las tornaria `npm test` dependente de
Docker, e um teste que precisa de banco escondido no meio dos que não precisam
faz com que ninguém saiba o que está exercitando ao rodar a suíte.

**Efeito:** nenhum requisito muda; um script a mais. O CI roda ambas.

**Encaminhamento:** aceito.

---

### D-007 · Oitava porta: `ProcessamentoRepositorio` — 2026-08-30

**Especificação dizia:** [`05-arquitetura.md`](05-arquitetura.md) §5.2 lista
seis portas; a D-004 já acrescentara a sétima (`GeradorDeId`).

**O que foi implementado:** uma porta separada para o que o processamento
persiste — tentativas, extrações e o desfecho do documento.

**Por quê:** são agregados diferentes. `DocumentoRepositorio` cuida da
identidade do documento e dos seus recebimentos; este cuida do histórico de
execução. Enfiar os dois na mesma porta produziria uma interface de quinze
métodos com duas responsabilidades — e o motivo pelo qual `concluirComSucesso`
existe (gravar extração e documento na mesma transação) não faria sentido na
outra.

**Efeito:** nenhum requisito muda.

**Encaminhamento:** aceito. Numa revisão, `§5.2` passa a listar oito portas.

---

### D-008 · `identificar()` na porta do extrator — 2026-08-30

**Especificação dizia:** [ADR-004](adr/ADR-004-porta-extrator.md) afirma que "a
porta não conhece prompt", e que expor prompt na porta faria o domínio conhecer
a técnica de implementação de um fornecedor específico.

**O que foi implementado:** a porta ganhou `identificar(etapa, tipo?)`, que
devolve fornecedor, modelo, id e hash do prompt, e versão do schema — **sem o
texto do prompt** e sem fazer chamada nenhuma.

**Por quê:** duas exigências da própria especificação tornaram isso necessário.
A tentativa é gravada **antes** da chamada (RNF-36, docs/07 §7.4), e precisa da
procedência naquele momento; e a guarda de idempotência compara exatamente a
combinação documento + prompt + hash + modelo + schema (RF-M12), que também
precisa ser conhecida antes de decidir se vale gastar.

Sem isso, a primeira versão deste código abria a tentativa com os campos
preenchidos como `'pendente'` e a guarda comparava um `promptId` montado à mão
a partir do nome do tipo — ou seja, a rastreabilidade e a economia viravam
teatro.

**Por que não contradiz o ADR-004:** o que o ADR protege é o domínio não
receber nem escolher a redação do prompt, e isso continua valendo — quem decide
o texto é o adaptador. O que se expõe agora é apenas a **procedência**, que é
dado de auditoria, não técnica de implementação.

**Efeito:** o ADR-004 permanece válido; a suíte de contrato
(`extrator-de-documento.contrato.ts`) passou a verificar que todo adaptador
declara essa identificação corretamente, inclusive que classificação e extração
usam prompts distintos.

**Encaminhamento:** aceito. O ADR-004 ganha uma nota numa revisão futura.

## Modelo de entrada

```
### D-001 · <título curto> — AAAA-MM-DD

**Especificação dizia:** <trecho, com link para o documento e a seção>
**O que foi implementado:** <o que de fato existe no código>
**Por quê:** <a razão — o que só ficou visível ao implementar>
**Efeito:** <requisitos, critérios de aceite ou ADRs afetados>
**Encaminhamento:** <especificação atualizada / ADR sucessor criado / aceito como está>
```

---

### D-009 · Nona porta: RegistroDeAuditoria — 2026-08-30

**Especificação dizia:** [05-arquitetura.md](05-arquitetura.md) §5.2 lista seis
portas; D-004 e D-007 acrescentaram a sétima e a oitava.

**O que foi implementado:** uma nona, para a trilha de auditoria.

**Por quê:** auditoria e log são coisas diferentes, e a especificação já dizia
isso em [11-observabilidade.md](11-observabilidade.md) §11.1 — log é
operacional, efêmero e nunca contém dado pessoal; auditoria é dado de negócio,
permanente, e contém dado pessoal quando essa é justamente a finalidade. Usar a
porta Registrador para as duas coisas apagaria a distinção que a própria
especificação estabelece, e a regra de nenhum dado pessoal em log deixaria de
poder ser absoluta.

**Efeito:** nenhum requisito muda. O adaptador nunca lança: auditoria que
derruba a operação principal transforma um problema de observabilidade em
indisponibilidade.

**Encaminhamento:** aceito. Numa revisão, §5.2 passa a listar nove portas — e
vale registrar o padrão: das três portas acrescentadas, nenhuma foi
flexibilidade especulativa; todas apareceram por uma exigência que a própria
especificação já fazia em outro documento.
