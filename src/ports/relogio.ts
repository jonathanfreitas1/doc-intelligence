/**
 * O relógio como porta.
 *
 * Parece exagero para uma função de uma linha, e não é: a política de
 * confiança e o gerador de nome usam data, e teste de negócio que depende de
 * `new Date()` é intermitente. Uma interface de um método elimina uma classe
 * inteira de teste instável — e o lint impede que o domínio leia o relógio
 * direto (AGENTS.md §3).
 */
export interface Relogio {
  agora(): Date;
}
