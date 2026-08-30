/**
 * Autenticação por chave de API (ADR-012).
 *
 * Suficiente porque o consumidor do MVP é sistema, não pessoa — o enunciado é
 * explícito: "consumido por outros sistemas internos do escritório, e não por
 * um navegador anônimo na internet aberta". Quando houver pessoas (na
 * conferência humana), isto vira OIDC, e a troca acontece só neste arquivo.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

import type { Configuracao, Consumidor } from '../../composition/configuracao.js';
import { ErroDeRequisicao } from './erros-http.js';

/**
 * Comparação em tempo constante.
 *
 * `===` em segredo vaza informação por tempo: a comparação termina no primeiro
 * byte diferente, e medir isso permite descobrir a chave caractere a
 * caractere. `timingSafeEqual` exige buffers do mesmo tamanho, então
 * comparamos os digests — que sempre têm 32 bytes, e não revelam nem o
 * comprimento da chave.
 */
function iguaisEmTempoConstante(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  return timingSafeEqual(digestA, digestB);
}

function extrairChave(cabecalho: string | undefined): string | null {
  if (cabecalho === undefined) return null;
  const [esquema, valor] = cabecalho.split(' ');
  if (esquema?.toLowerCase() !== 'bearer' || !valor) return null;
  return valor;
}

export function autenticar(configuracao: Configuracao) {
  return async function (requisicao: FastifyRequest): Promise<void> {
    const chave = extrairChave(requisicao.headers.authorization);

    if (chave === null) {
      throw new ErroDeRequisicao(
        401,
        'NAO_AUTENTICADO',
        'Credencial ausente. Use o cabeçalho Authorization: Bearer <chave>.',
      );
    }

    let encontrado: Consumidor | null = null;
    // Percorre todas as chaves mesmo depois de achar: sair no primeiro acerto
    // reintroduz a diferença de tempo que a comparação constante evita.
    for (const [candidata, consumidor] of configuracao.consumidores) {
      if (iguaisEmTempoConstante(chave, candidata)) encontrado = consumidor;
    }

    if (encontrado === null) {
      throw new ErroDeRequisicao(401, 'NAO_AUTENTICADO', 'Credencial inválida.');
    }

    requisicao.consumidor = encontrado;
  };
}

export function exigirPapel(papel: 'admin') {
  return async function (requisicao: FastifyRequest): Promise<void> {
    if (requisicao.consumidor?.papel !== papel) {
      throw new ErroDeRequisicao(
        403,
        'NAO_AUTORIZADO',
        'Esta operação exige um consumidor com papel de administração.',
      );
    }
  };
}
