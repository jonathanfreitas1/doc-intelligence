# ADR-012 — Chave de API no MVP, OIDC quando houver pessoas

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟢 baixa

## Contexto

O produto deve *"ser consumido por outros sistemas internos do escritório"* — o
consumidor do MVP é **sistema**, não pessoa (H3). Pessoas só aparecem com a
conferência humana, que está fora do MVP
([ADR-010](ADR-010-fila-conferencia-reserva.md)).

Os dados são pessoais e alguns sensíveis (F-13), então nenhuma rota pode ficar
aberta.

## Decisão

**MVP:** chave de API por consumidor, em `Authorization: Bearer <chave>`.

- Uma chave por consumidor, com identidade — toda ação registra qual foi usada.
- Comparação em tempo constante (comparar com `===` vaza informação por tempo).
- Chaves só por variável de ambiente; nunca no repositório.
- Dois papéis: `servico` (enviar, consultar) e `admin` (reprocessar).
- `/health` e `/health/pronto` abertos.

**Produção, quando houver pessoas:** OIDC/SSO do escritório, com papéis por
usuário.

## Alternativas consideradas

**A. Sem autenticação no MVP** ("é só uma fatia vertical").
*Contra:* o sistema recebe e devolve RG e laudo médico. Uma fatia vertical que
ignora autenticação não é vertical — falta a camada que mais importa aqui.
Descartada.

**B. Chave de API.** ✅

**C. JWT emitido pelo próprio serviço.**
*A favor:* expiração, claims, sem estado.
*Contra:* exige emissor, rotação de chave de assinatura e um endpoint de login —
para clientes que são **máquinas com credencial de longa duração**. É construir
metade de um provedor de identidade para não usá-lo.

**D. OIDC desde o MVP.**
*A favor:* o alvo final; sem migração depois.
*Contra:* precisa de provedor de identidade rodando; complica a execução local
(RNF-62) e os testes (RNF-63). E **não há usuários pessoa no MVP** — seria
autenticar ninguém.

**E. mTLS.**
*A favor:* forte, apropriado entre serviços internos.
*Contra:* operação de certificados desproporcional para este estágio.

## Alternativa escolhida

**B no MVP, D quando houver pessoas.**

## Justificativa

1. **Adequação ao consumidor real.** O MVP é consumido por sistemas; chave de API
   é o mecanismo padrão para isso, e é o que qualquer sistema interno já sabe usar.
2. **Não bloqueia o caminho para OIDC.** A autenticação é um *hook* na borda que
   produz um `Ator` (identidade + papéis). Trocar o mecanismo é trocar esse hook —
   nada abaixo dele muda.
3. **Chave com identidade preserva a auditoria.** `recebido_por` e
   `evento_auditoria.ator` já registram *quem*; a diferença entre chave e OIDC é a
   qualidade da identidade, não a existência dela.
4. **Roda em qualquer lugar**, sem provedor externo (RNF-62, RNF-63).
5. **A decisão é reversível e barata.**

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| **Chave de longa duração, sem expiração** | 🟡 Risco real. Mitigado por rotação manual (P8) e por ser rede interna (H11) |
| Sem identidade de pessoa | Aceito enquanto não houver pessoas. **Vira bloqueio no dia da conferência** |
| Sem revogação imediata | Reiniciar o processo com a chave removida. Grosseiro, mas funciona nesse porte |
| Papel por chave, não por usuário | Idem |
| Chave em variável de ambiente | Aceitável no MVP; cofre de segredos em produção |

## Gatilho para migrar

**A primeira pessoa que precisar acessar o sistema.** Ou seja: junto com a
conferência humana. Não é um "quando der" — é uma dependência declarada da
próxima fatia.
