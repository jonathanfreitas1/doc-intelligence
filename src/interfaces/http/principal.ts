/**
 * Ponto de entrada da API.
 *
 * O worker tem o seu próprio (`src/worker/principal.ts`): dois processos, um
 * artefato. Não são dois serviços — compartilham domínio e modelo de dados
 * inteiros, e o único motivo para separá-los seria escalar, o que já é
 * possível rodando mais processos do mesmo build (docs/05 §5.2).
 */

import { carregarConfiguracao } from '../../composition/configuracao.js';
import { montarAplicacao } from '../../composition/montar.js';
import { criarServidor } from './servidor.js';

try {
  process.loadEnvFile('.env');
} catch {
  // sem .env local: as variáveis vêm do ambiente
}

const configuracao = carregarConfiguracao();
const aplicacao = montarAplicacao(configuracao);
const servidor = await criarServidor({
  configuracao,
  registrador: aplicacao.registrador,
  receberDocumento: aplicacao.receberDocumento,
  consultarDocumento: aplicacao.consultarDocumento,
  listarDocumentos: aplicacao.listarDocumentos,
  obterArquivo: aplicacao.obterArquivo,
  reprocessarDocumento: aplicacao.reprocessarDocumento,
  verificarDependencias: aplicacao.verificarDependencias,
});

async function encerrar(sinal: string): Promise<void> {
  aplicacao.registrador.registrar('info', 'api.encerrando', { sinal });
  await servidor.close();
  await aplicacao.encerrar();
  process.exit(0);
}

process.on('SIGTERM', () => void encerrar('SIGTERM'));
process.on('SIGINT', () => void encerrar('SIGINT'));

await servidor.listen({ port: configuracao.porta, host: '0.0.0.0' });

aplicacao.registrador.registrar('info', 'api.iniciada', {
  porta: configuracao.porta,
  armazenamento: configuracao.diretorioDeArmazenamento,
  tamanhoMaximoBytes: configuracao.tamanhoMaximoBytes,
});
