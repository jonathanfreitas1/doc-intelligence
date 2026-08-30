/**
 * Log estruturado com Pino.
 *
 * A proteção contra vazamento de dado pessoal é em DUAS camadas, e a ordem
 * importa (docs/11 §11.6):
 *
 *   1ª — lista de permissão: cada evento declara os campos que emite, e a
 *        porta `Registrador` só aceita valores escalares. É o que impede que
 *        alguém despeje um objeto inteiro numa depuração.
 *   2ª — redação por chave conhecida, aqui embaixo. É rede de segurança, não
 *        a defesa principal: uma lista de bloqueio nunca é completa.
 *
 * A defesa que realmente sustenta a regra é o teste de sentinela (CA11).
 */

import { pino } from 'pino';
import type { Logger } from 'pino';

import type { DadosDoEvento, NivelDeLog, Registrador } from '../../ports/registrador.js';

/**
 * Chaves que nunca devem aparecer no log, ainda que alguém as passe por
 * engano. Nomes de arquivo entram aqui porque costumam conter o nome da
 * pessoa — "rg-de-maria-da-silva.jpeg" (F-10, RNF-24).
 */
const CHAVES_REDIGIDAS = [
  'campos',
  'valor',
  'valores',
  'cpf',
  'nome',
  'nomeOriginal',
  'nomeArquivoEnviado',
  'titular',
  'paciente',
  'conteudo',
  'hashConteudo',
  '*.campos',
  '*.valor',
];

export function criarLoggerPino(nivel: string, bonito: boolean): Logger {
  return pino({
    level: nivel,
    redact: { paths: CHAVES_REDIGIDAS, censor: '[redigido]' },
    ...(bonito
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }
      : {}),
  });
}

export class RegistradorPino implements Registrador {
  readonly #logger: Logger;

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  registrar(nivel: NivelDeLog, evento: string, dados: DadosDoEvento = {}): void {
    // `evento` também é a mensagem: quem lê o log cru vê o nome do evento, e
    // quem consulta por campo estruturado encontra o mesmo valor em `evento`.
    this.#logger[nivel]({ evento, ...dados }, evento);
  }

  com(contexto: DadosDoEvento): Registrador {
    return new RegistradorPino(this.#logger.child(contexto));
  }
}
