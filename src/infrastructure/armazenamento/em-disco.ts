/**
 * Armazenamento de blobs em disco (ADR-011).
 *
 * Adaptador do MVP. A porta é modelada sobre a semântica de S3 — chave opaca,
 * fluxo de entrada e de saída, nenhuma noção de diretório — para que trocar
 * por S3 seja só trocar este arquivo.
 *
 * O trabalho todo acontece em UMA passada sobre o fluxo: hash, contagem de
 * bytes, detecção de tipo e gravação. Ler o arquivo duas vezes dobraria I/O em
 * cima de fotografias de 5 a 12 MB, que é o caso comum aqui (fato b).
 */

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';

import { fileTypeFromBuffer } from 'file-type';

import type {
  ArmazenamentoDeArquivos,
  ArquivoRecebido,
  OpcoesDeRecebimento,
} from '../../ports/armazenamento-de-arquivos.js';

/**
 * Quantos bytes iniciais guardar em memória para detectar o tipo. 4100 é o
 * mínimo recomendado pela `file-type` para cobrir todos os formatos que ela
 * reconhece — inclusive HEIC, cuja assinatura não está nos primeiros bytes.
 */
const BYTES_PARA_DETECCAO = 4_100;

export class ArmazenamentoEmDisco implements ArmazenamentoDeArquivos {
  readonly #base: string;
  readonly #temporarios: string;
  readonly #definitivos: string;

  constructor(diretorioBase: string) {
    this.#base = resolve(diretorioBase);
    this.#temporarios = join(this.#base, 'temporarios');
    this.#definitivos = join(this.#base, 'documentos');
  }

  async receber(fluxo: Readable, opcoes: OpcoesDeRecebimento): Promise<ArquivoRecebido> {
    await this.#prepararDiretorios();

    const referenciaTemporaria = `${randomUUID()}.parcial`;
    const caminho = join(this.#temporarios, referenciaTemporaria);

    const hash = createHash('sha256');
    const escrita = createWriteStream(caminho);

    const inicio: Buffer[] = [];
    let bytesDoInicio = 0;
    let tamanhoBytes = 0;
    let excedeuLimite = false;

    try {
      for await (const pedaco of fluxo) {
        const bloco: Buffer = Buffer.isBuffer(pedaco) ? pedaco : Buffer.from(pedaco as Uint8Array);

        // O limite é aplicado ANTES de consumir o bloco: passar daqui,
        // interrompemos a leitura. Ler 2 GB para depois recusar é a negação de
        // serviço mais fácil que existe (RNF-19).
        if (tamanhoBytes + bloco.length > opcoes.tamanhoMaximoBytes) {
          excedeuLimite = true;
          break;
        }

        tamanhoBytes += bloco.length;
        hash.update(bloco);

        if (bytesDoInicio < BYTES_PARA_DETECCAO) {
          inicio.push(bloco);
          bytesDoInicio += bloco.length;
        }

        // Respeitar backpressure: sem isto, um arquivo grande chegando mais
        // rápido que o disco escreve acumula na memória do processo.
        if (!escrita.write(bloco)) await once(escrita, 'drain');
      }

      escrita.end();
      await finished(escrita);
    } catch (erro) {
      escrita.destroy();
      await this.descartar(referenciaTemporaria);
      throw erro;
    }

    return {
      hashConteudo: hash.digest('hex'),
      tamanhoBytes,
      // Magic bytes, nunca a extensão nem o Content-Type declarado (RNF-15).
      mimeTypeDetectado: await this.#detectarTipo(Buffer.concat(inicio)),
      referenciaTemporaria,
      excedeuLimite,
    };
  }

  async efetivar(referenciaTemporaria: string, chave: string): Promise<void> {
    await this.#prepararDiretorios();
    const origem = this.#caminhoTemporario(referenciaTemporaria);
    const destino = this.#caminhoDefinitivo(chave);
    await rename(origem, destino);
  }

  async descartar(referenciaTemporaria: string): Promise<void> {
    // Nunca lança: é chamado em caminho de erro, e falhar aqui esconderia o
    // erro original que motivou o descarte.
    await rm(this.#caminhoTemporario(referenciaTemporaria), { force: true }).catch(() => undefined);
  }

  async ler(chave: string): Promise<Readable> {
    const caminho = this.#caminhoDefinitivo(chave);
    await stat(caminho);
    return createReadStream(caminho);
  }

  async existe(chave: string): Promise<boolean> {
    try {
      await stat(this.#caminhoDefinitivo(chave));
      return true;
    } catch {
      return false;
    }
  }

  async #detectarTipo(inicio: Buffer): Promise<string | null> {
    if (inicio.length === 0) return null;
    const detectado = await fileTypeFromBuffer(inicio);
    return detectado?.mime ?? null;
  }

  /**
   * Sem cache de "já preparei".
   *
   * A versão anterior guardava um booleano e pulava o `mkdir` nas chamadas
   * seguintes. Parecia uma otimização óbvia e criava uma fragilidade real: se
   * o diretório sumisse em tempo de execução — volume desmontado, `tmpfs`
   * limpo, alguém apagando a pasta — TODA operação seguinte falhava com 500,
   * sem chance de recuperação e sem reiniciar o processo. Foi assim que
   * descobri: apaguei `storage/` e a API em execução passou a errar em tudo.
   *
   * `mkdir -p` é idempotente e custa uma syscall. A 800 documentos por dia,
   * trocar recuperação automática por essa economia é um mau negócio.
   */
  async #prepararDiretorios(): Promise<void> {
    await mkdir(this.#temporarios, { recursive: true });
    await mkdir(this.#definitivos, { recursive: true });
  }

  #caminhoTemporario(referencia: string): string {
    return this.#dentroDe(this.#temporarios, referencia);
  }

  #caminhoDefinitivo(chave: string): string {
    return this.#dentroDe(this.#definitivos, chave);
  }

  /**
   * Defesa em profundidade. As chaves são geradas por nós a partir do id do
   * documento (RNF-16), então em tese nunca conteriam `..` ou barra — mas "em
   * tese" é exatamente o que se descobre estar errado depois. Um adaptador de
   * armazenamento que aceita construir caminho arbitrário é travessia de
   * diretório esperando acontecer.
   */
  #dentroDe(diretorio: string, nome: string): string {
    const caminho = resolve(diretorio, nome);
    if (caminho !== resolve(diretorio, '.') && !caminho.startsWith(resolve(diretorio) + sep)) {
      throw new Error(`Chave de armazenamento inválida: ${JSON.stringify(nome)}`);
    }
    return caminho;
  }
}
