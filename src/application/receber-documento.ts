/**
 * Caso de uso: receber um documento (RF-M1 a RF-M4).
 *
 * Tudo aqui roda em milissegundos e é síncrono. A fronteira assíncrona começa
 * logo depois: este caso de uso persiste e enfileira, e devolve. Quem conversa
 * com o fornecedor de IA é o worker (ADR-001).
 *
 * A ordem das operações não é arbitrária — está justificada em docs/05 §5.4 e
 * comentada nos pontos onde a alternativa parece melhor e não é.
 */

import type { Readable } from 'node:stream';

import type { MotivoDeRecusa } from '../domain/arquivo.js';
import { validarArquivo } from '../domain/arquivo.js';
import type { Canal, Documento } from '../domain/documento.js';
import { chaveDeArmazenamento, novoDocumento } from '../domain/documento.js';
import type { ArmazenamentoDeArquivos } from '../ports/armazenamento-de-arquivos.js';
import type { DocumentoRepositorio } from '../ports/documento-repositorio.js';
import type { GeradorDeId } from '../ports/gerador-de-id.js';
import type { Registrador } from '../ports/registrador.js';
import type { RegistroDeAuditoria } from '../ports/registro-de-auditoria.js';
import type { Relogio } from '../ports/relogio.js';

export interface ComandoReceberDocumento {
  readonly fluxo: Readable;
  readonly nomeOriginal: string;
  readonly canal: Canal;
  readonly referenciaExterna: string | null;
  readonly chaveIdempotencia: string | null;
  readonly recebidoPor: string;
  readonly correlationId: string;
}

export interface ResultadoDeRecebimento {
  readonly documento: Documento;
  readonly duplicado: boolean;
  readonly totalDeRecebimentos: number;
}

/** Erro de negócio, não defeito: a borda HTTP o traduz para 4xx. */
export class ArquivoRecusado extends Error {
  readonly motivo: MotivoDeRecusa;
  readonly detalhe: string | null;

  constructor(motivo: MotivoDeRecusa, detalhe: string | null = null) {
    super(`Arquivo recusado: ${motivo}`);
    this.name = 'ArquivoRecusado';
    this.motivo = motivo;
    this.detalhe = detalhe;
  }
}

export interface DependenciasDeRecebimento {
  readonly repositorio: DocumentoRepositorio;
  readonly armazenamento: ArmazenamentoDeArquivos;
  readonly relogio: Relogio;
  readonly ids: GeradorDeId;
  readonly registrador: Registrador;
  readonly auditoria: RegistroDeAuditoria;
  readonly tamanhoMaximoBytes: number;
}

export class ReceberDocumento {
  readonly #deps: DependenciasDeRecebimento;

  constructor(deps: DependenciasDeRecebimento) {
    this.#deps = deps;
  }

  async executar(comando: ComandoReceberDocumento): Promise<ResultadoDeRecebimento> {
    const { repositorio, armazenamento, relogio, ids, registrador } = this.#deps;
    const log = registrador.com({ correlationId: comando.correlationId });

    // 1. Idempotência de requisição: a mesma tentativa lógica de envio, repetida
    //    porque a rede caiu antes da resposta chegar, não cria nada de novo.
    if (comando.chaveIdempotencia !== null) {
      const anterior = await repositorio.buscarPorChaveDeIdempotencia(comando.chaveIdempotencia);
      if (anterior !== null) {
        const documento = await repositorio.buscarPorId(anterior.documentoId);
        if (documento !== null) {
          const recebimentos = await repositorio.listarRecebimentos(documento.id);
          log.registrar('info', 'documento.idempotencia_reaproveitada', {
            documentoId: documento.id,
          });
          return {
            documento,
            duplicado: true,
            totalDeRecebimentos: recebimentos.length,
          };
        }
      }
    }

    // 2. Uma única passada sobre o fluxo: grava temporário, calcula SHA-256 e
    //    detecta o tipo real. Ler o arquivo duas vezes dobraria I/O sem motivo.
    const recebido = await armazenamento.receber(comando.fluxo, {
      tamanhoMaximoBytes: this.#deps.tamanhoMaximoBytes,
    });

    // 3. Validação. Recusar ANTES de efetivar é o que impede que arquivo
    //    inválido polua o armazenamento definitivo.
    const validacao = validarArquivo({
      mimeTypeDetectado: recebido.mimeTypeDetectado,
      tamanhoBytes: recebido.tamanhoBytes,
      tamanhoMaximoBytes: this.#deps.tamanhoMaximoBytes,
    });

    const recusar = async (motivo: MotivoDeRecusa): Promise<never> => {
      await armazenamento.descartar(recebido.referenciaTemporaria);
      log.registrar('warn', 'documento.rejeitado', {
        motivo,
        mimeDetectado: recebido.mimeTypeDetectado,
        tamanhoBytes: recebido.tamanhoBytes,
      });
      throw new ArquivoRecusado(motivo, recebido.mimeTypeDetectado);
    };

    // A leitura parou no limite: o tamanho registrado é o do que coube, então
    // a validação por tamanho não teria como reprovar. Este caso vem primeiro.
    // `return` e não `await`: é o que faz o TypeScript estreitar `validacao`
    // para o caso aceito nas linhas seguintes.
    if (recebido.excedeuLimite) return recusar('ARQUIVO_MUITO_GRANDE');
    if (!validacao.aceito) return recusar(validacao.motivo);

    const agora = relogio.agora();

    // 4. Consulta rápida pelo hash: é o caminho feliz da duplicata óbvia, e
    //    evita gravar o blob definitivo à toa. NÃO é a garantia de unicidade —
    //    essa é o índice único, aplicado no passo 6 (RNF-42, ADR-007).
    const jaExistente = await repositorio.buscarPorHash(recebido.hashConteudo);
    if (jaExistente !== null) {
      await armazenamento.descartar(recebido.referenciaTemporaria);
    }

    const id = ids.gerar();
    const chave = chaveDeArmazenamento(id, validacao.extensao);

    if (jaExistente === null) {
      // 5. Blob antes do commit, deliberadamente: se o commit falhar, sobra um
      //    órfão de disco (desperdício, limpável). A ordem inversa deixaria
      //    linha apontando para arquivo inexistente, que é erro de leitura.
      await armazenamento.efetivar(recebido.referenciaTemporaria, chave);
    }

    // 6. Documento, recebimento e tarefa na mesma transação (RF-M4). O
    //    adaptador trata a violação de unicidade como caminho normal e devolve
    //    DUPLICATA — inclusive quando dois uploads simultâneos do mesmo arquivo
    //    passaram os dois pelo passo 4.
    const resultado = await repositorio.registrarRecebimento({
      candidato: novoDocumento({
        id,
        hashConteudo: recebido.hashConteudo,
        nomeOriginal: comando.nomeOriginal,
        mimeType: validacao.mimeType,
        tamanhoBytes: recebido.tamanhoBytes,
        chaveArmazenamento: chave,
        agora,
      }),
      recebimento: {
        id: ids.gerar(),
        canal: comando.canal,
        referenciaExterna: comando.referenciaExterna,
        chaveIdempotencia: comando.chaveIdempotencia,
        nomeArquivoEnviado: comando.nomeOriginal,
        recebidoPor: comando.recebidoPor,
        recebidoEm: agora,
      },
      tarefa: { id: ids.gerar(), correlationId: comando.correlationId, visivelEm: agora },
    });

    const duplicado = resultado.situacao === 'DUPLICATA';

    if (duplicado) {
      // Nenhuma tarefa foi enfileirada e nenhuma chamada ao fornecedor
      // acontecerá: é aqui que a deduplicação vira dinheiro economizado.
      log.registrar('info', 'documento.duplicata_detectada', {
        documentoId: resultado.documento.id,
        totalDeRecebimentos: resultado.totalDeRecebimentos,
        canal: comando.canal,
      });
    } else {
      // hashPrefixo, e não o hash inteiro: basta para correlacionar numa
      // investigação e não permite reconstruir nada (docs/11 §11.3).
      log.registrar('info', 'documento.recebido', {
        documentoId: resultado.documento.id,
        mimeType: validacao.mimeType,
        tamanhoBytes: recebido.tamanhoBytes,
        canal: comando.canal,
        hashPrefixo: recebido.hashConteudo.slice(0, 12),
      });
    }

    // Auditoria depois do log e sem await bloqueante do resultado: ela nunca
    // lanca, entao nao pode impedir a resposta ao cliente.
    await this.#deps.auditoria.registrar({
      id: ids.gerar(),
      entidade: 'documento',
      entidadeId: resultado.documento.id,
      acao: duplicado ? 'DUPLICATA_DETECTADA' : 'DOCUMENTO_RECEBIDO',
      ator: comando.recebidoPor,
      atorTipo: 'API_KEY',
      dadosDepois: {
        canal: comando.canal,
        mimeType: validacao.mimeType,
        tamanhoBytes: recebido.tamanhoBytes,
        totalDeRecebimentos: resultado.totalDeRecebimentos,
      },
      correlationId: comando.correlationId,
      ocorridoEm: agora,
    });

    return {
      documento: resultado.documento,
      duplicado,
      totalDeRecebimentos: resultado.totalDeRecebimentos,
    };
  }
}
