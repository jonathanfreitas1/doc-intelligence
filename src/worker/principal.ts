/**
 * Ponto de entrada do worker.
 *
 * Mesmo artefato da API, ponto de entrada diferente (docs/05 §5.2). Escalar é
 * rodar mais processos deste — nenhuma coordenação externa é necessária,
 * porque quem arbitra é o `SKIP LOCKED` no banco.
 */

import { carregarConfiguracao } from '../composition/configuracao.js';
import { montarAplicacao } from '../composition/montar.js';

try {
  process.loadEnvFile('.env');
} catch {
  // sem .env local: as variáveis vêm do ambiente
}

const configuracao = carregarConfiguracao();
const aplicacao = montarAplicacao(configuracao);
const laco = aplicacao.criarLacoDoWorker();

let encerrando = false;

async function encerrar(sinal: string): Promise<void> {
  if (encerrando) return;
  encerrando = true;

  aplicacao.registrador.registrar('info', 'worker.encerrando', {
    sinal,
    worker: configuracao.workerId,
  });

  // Para de reivindicar; a tarefa em andamento termina antes de sair. Matar no
  // meio deixaria a tarefa presa até o lease expirar — funciona, mas atrasa o
  // documento sem necessidade.
  laco.parar();
}

process.on('SIGTERM', () => void encerrar('SIGTERM'));
process.on('SIGINT', () => void encerrar('SIGINT'));

await laco.iniciar();
await aplicacao.encerrar();
process.exit(0);
