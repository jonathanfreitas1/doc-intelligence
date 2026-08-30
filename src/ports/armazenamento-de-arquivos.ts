/**
 * O armazenamento de blobs.
 *
 * A porta é modelada sobre a semântica de S3 — chave opaca, escrita e leitura
 * por fluxo, nenhuma noção de diretório ou permissão de arquivo — para que
 * trocar o adaptador de disco pelo de S3 seja de fato só um adaptador
 * (ADR-011). Se aparecesse `caminho` aqui, a promessa estaria quebrada.
 *
 * O ciclo em duas fases (`receber` → `efetivar`) reproduz o fluxo de
 * docs/05 §5.4: o arquivo é gravado em temporário enquanto é lido, validado
 * depois, e só então movido para a chave definitiva. Isso permite recusar um
 * arquivo sem ter poluído o armazenamento definitivo.
 */

import type { Readable } from 'node:stream';

export interface ArquivoRecebido {
  /** SHA-256 do conteúdo, calculado durante a gravação — o arquivo é lido uma vez só. */
  readonly hashConteudo: string;
  readonly tamanhoBytes: number;
  /** Detectado por magic bytes. `null` quando não foi possível determinar. */
  readonly mimeTypeDetectado: string | null;
  /** Referência ao temporário. Só faz sentido para este adaptador. */
  readonly referenciaTemporaria: string;
  /** Verdadeiro se a leitura parou por exceder o limite (RNF-19). */
  readonly excedeuLimite: boolean;
}

export interface OpcoesDeRecebimento {
  /**
   * Aplicado DURANTE o streaming. Ler 2 GB para depois recusar é a negação de
   * serviço mais fácil que existe.
   */
  readonly tamanhoMaximoBytes: number;
}

export interface ArmazenamentoDeArquivos {
  /** Consome o fluxo uma única vez, calculando hash e detectando tipo no caminho. */
  receber(fluxo: Readable, opcoes: OpcoesDeRecebimento): Promise<ArquivoRecebido>;

  /**
   * Promove o temporário à chave definitiva.
   *
   * Acontece ANTES do commit no banco, de propósito: se o commit falhar, sobra
   * um blob órfão — desperdício de disco, limpável por varredura. A ordem
   * inversa deixaria uma linha apontando para arquivo inexistente, que é erro
   * em tempo de leitura. Órfão silencioso de disco é melhor que referência
   * quebrada de banco (docs/05 §5.4).
   */
  efetivar(referenciaTemporaria: string, chave: string): Promise<void>;

  /** Descarta o temporário de um arquivo recusado. Nunca lança. */
  descartar(referenciaTemporaria: string): Promise<void>;

  ler(chave: string): Promise<Readable>;

  existe(chave: string): Promise<boolean>;
}
