/**
 * Configuração completa para testes, com sobrescritas pontuais.
 *
 * Existe porque montar o objeto à mão em cada teste fazia com que TODO campo
 * novo na configuração quebrasse os testes — três vezes seguidas. O valor
 * padrão fica num lugar só, e o teste declara apenas o que é relevante para
 * ele, o que também deixa mais óbvio o que cada teste está exercitando.
 */

import type { FastifyInstance } from 'fastify';

import type { Configuracao } from '../src/composition/configuracao.js';
import type { Aplicacao } from '../src/composition/montar.js';
import { criarServidor } from '../src/interfaces/http/servidor.js';

export const CHAVE_SERVICO = 'chave-de-teste-servico';
export const CHAVE_ADMIN = 'chave-de-teste-admin';

export function configuracaoDeTeste(sobrescritas: Partial<Configuracao> = {}): Configuracao {
  return {
    porta: 0,
    nivelDeLog: 'error',
    logBonito: false,
    urlDoBanco: process.env.DATABASE_URL as string,
    consumidores: new Map([
      [CHAVE_SERVICO, { nome: 'atendimento', papel: 'servico' }],
      [CHAVE_ADMIN, { nome: 'operacao', papel: 'admin' }],
    ]),
    diretorioDeArmazenamento: '/tmp/docint-teste',
    tamanhoMaximoBytes: 20_000,
    extrator: 'mock',
    cenarioDoMock: 'sucesso-rapido',
    // Curto de propósito: o cenário de timeout precisa estourá-lo sem fazer a
    // suíte esperar 45 segundos.
    timeoutDaChamadaMs: 2_000,
    workerId: 'worker-de-teste',
    leaseTarefaMs: 300_000,
    workerLote: 1,
    workerIntervaloOciosoMs: 50,
    workerRecuperacaoMs: 30_000,
    workerMedicaoMs: 30_000,
    ...sobrescritas,
  };
}

/**
 * Monta o servidor a partir da aplicação já composta.
 *
 * Pelo mesmo motivo da função acima: repassar cada caso de uso à mão fazia com
 * que TODA rota nova quebrasse os testes de ponta a ponta. Aqui o repasse fica
 * num lugar só, e o teste cuida do que é teste.
 */
export function criarServidorDeTeste(aplicacao: Aplicacao): Promise<FastifyInstance> {
  return criarServidor({
    configuracao: aplicacao.configuracao,
    registrador: aplicacao.registrador,
    receberDocumento: aplicacao.receberDocumento,
    consultarDocumento: aplicacao.consultarDocumento,
    listarDocumentos: aplicacao.listarDocumentos,
    obterArquivo: aplicacao.obterArquivo,
    reprocessarDocumento: aplicacao.reprocessarDocumento,
    verificarDependencias: aplicacao.verificarDependencias,
  });
}
