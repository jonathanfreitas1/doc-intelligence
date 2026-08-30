/**
 * Caso de uso: processar um documento (RF-M5 a RF-M12).
 *
 * É o coração da fatia, e o único lugar onde os dois mundos se encontram: de um
 * lado o domínio determinístico, do outro um fornecedor lento, caro e falível.
 *
 * A sequência é a de docs/05 §5.4. Os pontos onde a alternativa parece melhor e
 * não é estão comentados.
 */

import { ehMimeAceito, extensaoDe } from '../domain/arquivo.js';
import {
  confiancaMinimaDosObrigatorios,
  decidirDestino,
  podeEnviarParaIA,
} from '../domain/confianca.js';
import type { MotivoDeRoteamento } from '../domain/confianca.js';
import {
  ErroDoExtrator,
  atrasoDoBackoffMs,
  destinoAoEsgotar,
  deveTentarDeNovo,
} from '../domain/erros.js';
import type { CategoriaDeErro } from '../domain/erros.js';
import { gerarNomePadronizado } from '../domain/nome-padronizado.js';
import { ehTipoConhecido } from '../domain/tipo-documento.js';
import type { TipoConhecido } from '../domain/tipo-documento.js';
import type { ArmazenamentoDeArquivos } from '../ports/armazenamento-de-arquivos.js';
import type { Documento } from '../domain/documento.js';
import type { DocumentoRepositorio } from '../ports/documento-repositorio.js';
import type {
  ArquivoParaAnalise,
  ContextoDeExecucao,
  ExtratorDeDocumento,
  IdentificacaoDaChamada,
  MetadadosDaChamada,
} from '../ports/extrator-de-documento.js';
import type { FilaDeTrabalho, Tarefa } from '../ports/fila-de-trabalho.js';
import type { GeradorDeId } from '../ports/gerador-de-id.js';
import type {
  EtapaDeProcessamento,
  ProcessamentoRepositorio,
} from '../ports/processamento-repositorio.js';
import type { Registrador } from '../ports/registrador.js';
import type { RegistroDeAuditoria } from '../ports/registro-de-auditoria.js';
import type { Relogio } from '../ports/relogio.js';

export interface OpcoesDeProcessamento {
  readonly timeoutDaChamadaMs: number;
}

export interface DependenciasDeProcessamento {
  readonly documentos: DocumentoRepositorio;
  readonly processamento: ProcessamentoRepositorio;
  readonly armazenamento: ArmazenamentoDeArquivos;
  readonly extrator: ExtratorDeDocumento;
  readonly fila: FilaDeTrabalho;
  readonly relogio: Relogio;
  readonly ids: GeradorDeId;
  readonly registrador: Registrador;
  readonly auditoria: RegistroDeAuditoria;
  readonly opcoes: OpcoesDeProcessamento;
  /** Injetado para que o jitter do backoff não torne o teste intermitente. */
  readonly sortear?: () => number;
}

interface ChamadaConcluida<T> {
  readonly resultado: T;
  readonly metadados: MetadadosDaChamada;
  readonly tentativaId: string;
}

export class ProcessarDocumento {
  readonly #d: DependenciasDeProcessamento;
  readonly #sortear: () => number;

  constructor(deps: DependenciasDeProcessamento) {
    this.#d = deps;
    this.#sortear = deps.sortear ?? Math.random;
  }

  async executar(tarefa: Tarefa, worker: string): Promise<void> {
    const log = this.#d.registrador.com({
      correlationId: tarefa.correlationId,
      documentoId: tarefa.documentoId,
      tarefaId: tarefa.id,
    });

    const documento = await this.#d.documentos.buscarPorId(tarefa.documentoId);
    if (documento === null) {
      // O documento sumiu. Não há o que processar, e insistir só ocuparia a fila.
      log.registrar('warn', 'processamento.documento_inexistente', {});
      await this.#d.fila.concluir(tarefa.id, worker);
      return;
    }

    log.registrar('info', 'processamento.iniciado', { tentativa: tarefa.tentativas });
    await this.#d.processamento.marcarEmProcessamento(documento.id, this.#d.relogio.agora());

    try {
      await this.#processar(tarefa, documento, log);
      await this.#d.fila.concluir(tarefa.id, worker);
    } catch (erro) {
      await this.#tratarFalha(erro, tarefa, worker, documento.id, log);
    }
  }

  async #processar(tarefa: Tarefa, documento: Documento, log: Registrador): Promise<void> {
    const arquivo: ArquivoParaAnalise = {
      abrirConteudo: () => this.#d.armazenamento.ler(documento.chaveArmazenamento),
      mimeType: documento.mimeType,
      tamanhoBytes: documento.tamanhoBytes,
      hashConteudo: documento.hashConteudo,
    };

    // ─── Etapa 1: classificar (ADR-005) ─────────────────────────────────────
    const idClassificacao = this.#d.extrator.identificar('CLASSIFICACAO');
    const classificacao = await this.#chamar('CLASSIFICACAO', idClassificacao, tarefa, log, (ctx) =>
      this.#d.extrator.classificar(arquivo, ctx),
    );

    const tipo = classificacao.resultado.tipo;
    const confiancaDaClassificacao = classificacao.resultado.confianca;

    // Tipo desconhecido corta ANTES da etapa cara (ADR-005, ponto 2).
    if (!ehTipoConhecido(tipo)) {
      await this.#encerrarEmConferencia(documento.id, null, confiancaDaClassificacao, 'TIPO_DESCONHECIDO', log);
      return;
    }

    // Tipo que o escritório decidiu não enviar ao fornecedor (RNF-27, CA16).
    if (!podeEnviarParaIA(tipo)) {
      await this.#encerrarEmConferencia(documento.id, tipo, confiancaDaClassificacao, 'TIPO_NAO_PROCESSAVEL_POR_IA', log);
      return;
    }

    // Extrair campos de um tipo em que não confiamos produziria dado errado com
    // aparência de dado certo — e ainda pagaríamos por isso.
    const semCamposAinda = decidirDestino({
      tipo,
      confiancaDaClassificacao,
      campos: {},
      confiancaPorCampo: {},
    });
    if (semCamposAinda.motivo === 'CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR') {
      await this.#encerrarEmConferencia(documento.id, tipo, confiancaDaClassificacao, semCamposAinda.motivo, log);
      return;
    }

    // ─── Guarda de idempotência, ANTES da chamada cara (RF-M12) ─────────────
    const idExtracao = this.#d.extrator.identificar('EXTRACAO', tipo);

    // Reprocessamento explicito PULA a guarda: aqui o objetivo e justamente
    // pagar de novo por um resultado novo (RNF-43). E a unica excecao, e ela e
    // pedida por uma pessoa, nunca deduzida.
    const jaFeito = tarefa.forcado
      ? false
      : await this.#d.processamento.jaProcessadoCom({
          documentoId: documento.id,
          promptId: idExtracao.promptId,
          promptHash: idExtracao.promptHash,
          modelo: idExtracao.modelo,
          schemaVersao: idExtracao.schemaVersao,
        });

    if (jaFeito) {
      // Reentrega por lease expirado. A tarefa conclui sem gastar de novo.
      log.registrar('info', 'processamento.ja_processado', { tipo, promptId: idExtracao.promptId });
      return;
    }

    // ─── Etapa 2: extrair ───────────────────────────────────────────────────
    const extracao = await this.#chamar('EXTRACAO', idExtracao, tarefa, log, (ctx) =>
      this.#d.extrator.extrair(arquivo, tipo, ctx),
    );

    const entradaDaDecisao = {
      tipo,
      confiancaDaClassificacao,
      campos: extracao.resultado.campos,
      confiancaPorCampo: extracao.resultado.confiancaPorCampo,
    };
    const decisao = decidirDestino(entradaDaDecisao);
    const agora = this.#d.relogio.agora();

    const nomeProposto = gerarNomePadronizado({
      tipo,
      campos: extracao.resultado.campos,
      dataDeReferencia: agora,
      idDocumento: documento.id,
      extensao: ehMimeAceito(documento.mimeType) ? extensaoDe(documento.mimeType) : 'bin',
    });

    const emConferencia = decisao.destino === 'CONFERENCIA';

    await this.#d.processamento.concluirComSucesso({
      documentoId: documento.id,
      tentativaId: extracao.tentativaId,
      extracaoId: this.#d.ids.gerar(),
      tipoDocumento: tipo,
      campos: extracao.resultado.campos,
      confiancaPorCampo: extracao.resultado.confiancaPorCampo,
      schemaVersao: extracao.metadados.schemaVersao,
      confiancaClassificacao: confiancaDaClassificacao,
      confiancaMinimaCampos: confiancaMinimaDosObrigatorios(entradaDaDecisao),
      nomeProposto,
      destino: decisao.destino,
      motivo: decisao.motivo,
      estado: emConferencia ? 'AGUARDANDO_CONFERENCIA' : 'PROCESSADO',
      itemDeConferenciaId: emConferencia ? this.#d.ids.gerar() : null,
      agora,
    });

    await this.#d.auditoria.registrar({
      id: this.#d.ids.gerar(),
      entidade: 'documento',
      entidadeId: documento.id,
      acao: emConferencia ? 'DOCUMENTO_ROTEADO_PARA_CONFERENCIA' : 'PROCESSAMENTO_CONCLUIDO',
      ator: 'worker',
      atorTipo: 'SISTEMA',
      dadosDepois: {
        tipo,
        destino: decisao.destino,
        motivo: decisao.motivo,
        confiancaClassificacao: confiancaDaClassificacao,
      },
      correlationId: tarefa.correlationId,
      ocorridoEm: agora,
    });

    log.registrar('info', 'processamento.concluido', {
      tipo,
      confiancaClassificacao: confiancaDaClassificacao,
      destino: decisao.destino,
      motivo: decisao.motivo,
      // Nomes de campo, nunca valores (RNF-24).
      camposEmDuvida: decisao.camposEmDuvida,
      tentativas: tarefa.tentativas,
    });
  }

  /**
   * Uma chamada ao fornecedor: tentativa aberta antes, timeout que aborta de
   * verdade, tentativa fechada depois — com custo e procedência registrados.
   */
  async #chamar<T extends { metadados: MetadadosDaChamada }>(
    etapa: EtapaDeProcessamento,
    identificacao: IdentificacaoDaChamada,
    tarefa: Tarefa,
    log: Registrador,
    acao: (contexto: ContextoDeExecucao) => Promise<T>,
  ): Promise<ChamadaConcluida<T>> {
    const tentativaId = this.#d.ids.gerar();
    const numero = await this.#d.processamento.proximoNumeroDeTentativa(tarefa.documentoId);
    const iniciadaEm = this.#d.relogio.agora();

    // A tentativa nasce ANTES da chamada. Se o processo morrer no meio, resta
    // evidência de que possivelmente gastamos dinheiro sem obter resultado.
    await this.#d.processamento.abrirTentativa({
      id: tentativaId,
      documentoId: tarefa.documentoId,
      tarefaId: tarefa.id,
      numero,
      etapa,
      fornecedor: identificacao.fornecedor,
      modeloSolicitado: identificacao.modelo,
      promptId: identificacao.promptId,
      promptHash: identificacao.promptHash,
      schemaVersao: identificacao.schemaVersao,
      iniciadaEm,
      correlationId: tarefa.correlationId,
    });

    log.registrar('info', 'provedor.chamada_iniciada', {
      etapa,
      fornecedor: identificacao.fornecedor,
      modelo: identificacao.modelo,
      promptId: identificacao.promptId,
      tentativa: numero,
    });

    // Timeout que CANCELA a conexão. Um timeout que só rejeita a promessa
    // deixaria a requisição correndo, consumindo socket e sendo cobrada.
    const controlador = new AbortController();
    const prazo = setTimeout(() => controlador.abort(), this.#d.opcoes.timeoutDaChamadaMs);

    try {
      const resultado = await acao({
        correlationId: tarefa.correlationId,
        sinalDeAborto: controlador.signal,
        prazoMs: this.#d.opcoes.timeoutDaChamadaMs,
      });

      const m = resultado.metadados;
      await this.#d.processamento.fecharTentativaComSucesso(tentativaId, {
        modeloReportado: m.modeloReportado,
        duracaoMs: m.duracaoMs,
        tokensEntrada: m.tokensEntrada,
        tokensSaida: m.tokensSaida,
        custoEstimadoMicros: m.custoEstimadoMicros,
        concluidaEm: this.#d.relogio.agora(),
      });

      log.registrar('info', 'provedor.chamada_concluida', {
        etapa,
        modelo: m.modeloReportado,
        promptId: m.promptId,
        duracaoMs: m.duracaoMs,
        custoMicros: m.custoEstimadoMicros,
      });

      return { resultado, metadados: m, tentativaId };
    } catch (erro) {
      const categoria: CategoriaDeErro =
        erro instanceof ErroDoExtrator ? erro.categoria : 'ERRO_FORNECEDOR';

      await this.#d.processamento.fecharTentativaComErro(tentativaId, {
        categoria,
        detalhe: String(erro instanceof Error ? erro.message : erro).slice(0, 300),
        duracaoMs: this.#d.relogio.agora().getTime() - iniciadaEm.getTime(),
        concluidaEm: this.#d.relogio.agora(),
      });

      // Timeout ganha evento próprio: é o único erro que pode ter sido cobrado
      // mesmo sem resposta (docs/08 §8.3), e merece ser contado à parte.
      log.registrar(
        'error',
        categoria === 'TIMEOUT' ? 'provedor.timeout' : 'provedor.chamada_erro',
        { etapa, erroCategoria: categoria, tentativa: numero },
      );

      throw erro;
    } finally {
      clearTimeout(prazo);
    }
  }

  async #encerrarEmConferencia(
    documentoId: string,
    tipo: TipoConhecido | null,
    confianca: number,
    motivo: MotivoDeRoteamento,
    log: Registrador,
  ): Promise<void> {
    await this.#d.processamento.concluirSemExtracao({
      documentoId,
      estado: 'AGUARDANDO_CONFERENCIA',
      tipoDocumento: tipo ?? 'DESCONHECIDO',
      confiancaClassificacao: confianca,
      destino: 'CONFERENCIA',
      motivo,
      nomeProposto: null,
      itemDeConferenciaId: this.#d.ids.gerar(),
      agora: this.#d.relogio.agora(),
    });

    log.registrar('info', 'documento.roteado_conferencia', { motivo, tipo });
  }

  /** Retry só para erro transitório, com limite por categoria (ADR-016). */
  async #tratarFalha(
    erro: unknown,
    tarefa: Tarefa,
    worker: string,
    documentoId: string,
    log: Registrador,
  ): Promise<void> {
    const categoria: CategoriaDeErro =
      erro instanceof ErroDoExtrator ? erro.categoria : 'ERRO_FORNECEDOR';

    if (deveTentarDeNovo(categoria, tarefa.tentativas)) {
      // `Retry-After` do fornecedor tem precedência sobre o nosso backoff:
      // ignorá-lo prolonga o bloqueio em vez de encurtá-lo.
      const atrasoMs =
        erro instanceof ErroDoExtrator && erro.esperarMs !== null
          ? erro.esperarMs
          : atrasoDoBackoffMs(tarefa.tentativas, this.#sortear());

      await this.#d.fila.reagendar(
        tarefa.id,
        worker,
        new Date(this.#d.relogio.agora().getTime() + atrasoMs),
      );

      log.registrar('warn', 'provedor.retry_agendado', {
        erroCategoria: categoria,
        tentativa: tarefa.tentativas,
        atrasoMs,
      });
      return;
    }

    // SCHEMA_INVALIDO e RECUSA_DE_CONTEUDO terminam em conferência, não em
    // falha: o documento provavelmente está bom e o problema é nosso.
    const estado = destinoAoEsgotar(categoria);
    const emConferencia = estado === 'AGUARDANDO_CONFERENCIA';

    await this.#d.processamento.concluirSemExtracao({
      documentoId,
      estado,
      // `DESCONHECIDO`, e não `null`, quando vai para conferência: a chamada
      // falhou, então de fato não sabemos o tipo — mas o documento precisa
      // dizer isso explicitamente. O CHECK `documento_processado_tem_resultado`
      // recusa AGUARDANDO_CONFERENCIA sem tipo, e é ele que pegou este defeito
      // antes de qualquer teste de aplicação.
      tipoDocumento: emConferencia ? 'DESCONHECIDO' : null,
      confiancaClassificacao: null,
      destino: emConferencia ? 'CONFERENCIA' : null,
      motivo: emConferencia ? 'FALHA_DE_PROCESSAMENTO' : null,
      nomeProposto: null,
      itemDeConferenciaId: emConferencia ? this.#d.ids.gerar() : null,
      agora: this.#d.relogio.agora(),
    });

    await this.#d.fila.falhar(tarefa.id, worker, categoria);

    await this.#d.auditoria.registrar({
      id: this.#d.ids.gerar(),
      entidade: 'documento',
      entidadeId: documentoId,
      acao: 'PROCESSAMENTO_FALHOU',
      ator: 'worker',
      atorTipo: 'SISTEMA',
      dadosDepois: { erroCategoria: categoria, estadoFinal: estado },
      correlationId: tarefa.correlationId,
      ocorridoEm: this.#d.relogio.agora(),
    });

    log.registrar('error', 'processamento.falha_permanente', {
      erroCategoria: categoria,
      tentativas: tarefa.tentativas,
      estadoFinal: estado,
    });
  }
}
