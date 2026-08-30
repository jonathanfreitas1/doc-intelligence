# Divergências entre especificação e implementação

Regra do projeto: **a especificação não é alterada em silêncio durante a
implementação.** Quando a realidade do código exigir divergir do que está em
`docs/`, a divergência é registrada aqui — com o que a especificação dizia, o que
foi feito, e por quê.

Se a divergência for grande o bastante para mudar uma decisão, ela vira um **ADR
novo** que substitui o anterior ([adr/README.md](adr/README.md)), e esta tabela
aponta para ele.

## Registro

_Nenhuma divergência até o momento — a implementação ainda não começou._

## Modelo de entrada

```
### D-001 · <título curto> — AAAA-MM-DD

**Especificação dizia:** <trecho, com link para o documento e a seção>
**O que foi implementado:** <o que de fato existe no código>
**Por quê:** <a razão — o que só ficou visível ao implementar>
**Efeito:** <requisitos, critérios de aceite ou ADRs afetados>
**Encaminhamento:** <especificação atualizada / ADR sucessor criado / aceito como está>
```
