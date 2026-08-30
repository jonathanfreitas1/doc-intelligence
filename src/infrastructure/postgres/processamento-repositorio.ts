/**
 * Adaptador PostgreSQL do `ProcessamentoRepositorio`.
 *
 * O método que merece atenção é `concluirComSucesso`: tudo numa transação, e a
 * extração vigente anterior é desmarcada ANTES de a nova ser inserida — o
 * índice único parcial `unique (documento_id) where vigente` recusaria as duas
 * ao mesmo tempo. Essa recusa é intencional: ela transforma um bug de
 * concorrência em erro imediato, em vez de duas linhas "vigentes" e uma leitura
 * que depende de sorte (ADR-008).
 */

import type { Prisma } from '@prisma/client';

import type {
  AberturaDeTentativa,
  ChaveDeIdempotencia,
  ConclusaoComSucesso,
  ConclusaoSemExtracao,
  FechamentoComErro,
  FechamentoComSucesso,
  ProcessamentoRepositorio,
} from '../../ports/processamento-repositorio.js';
import type { Extracao } from '../../domain/extracao.js';
import type { PrismaClient } from './cliente.js';

export class PostgresProcessamentoRepositorio implements ProcessamentoRepositorio {
  readonly #prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.#prisma = prisma;
  }

  async proximoNumeroDeTentativa(documentoId: string): Promise<number> {
    const agregado = await this.#prisma.tentativaProcessamento.aggregate({
      where: { documentoId },
      _max: { numero: true },
    });
    return (agregado._max.numero ?? 0) + 1;
  }

  async abrirTentativa(dados: AberturaDeTentativa): Promise<void> {
    await this.#prisma.tentativaProcessamento.create({
      data: {
        id: dados.id,
        documentoId: dados.documentoId,
        tarefaId: dados.tarefaId,
        numero: dados.numero,
        etapa: dados.etapa,
        estado: 'EM_ANDAMENTO',
        fornecedor: dados.fornecedor,
        modeloSolicitado: dados.modeloSolicitado,
        promptId: dados.promptId,
        promptHash: dados.promptHash,
        schemaVersao: dados.schemaVersao,
        iniciadaEm: dados.iniciadaEm,
        correlationId: dados.correlationId,
      },
    });
  }

  async fecharTentativaComSucesso(
    tentativaId: string,
    dados: FechamentoComSucesso,
  ): Promise<void> {
    await this.#prisma.tentativaProcessamento.update({
      where: { id: tentativaId },
      data: {
        estado: 'SUCESSO',
        modeloReportado: dados.modeloReportado,
        duracaoMs: dados.duracaoMs,
        tokensEntrada: dados.tokensEntrada,
        tokensSaida: dados.tokensSaida,
        custoEstimadoMicros:
          dados.custoEstimadoMicros === null ? null : BigInt(dados.custoEstimadoMicros),
        concluidaEm: dados.concluidaEm,
      },
    });
  }

  async fecharTentativaComErro(tentativaId: string, dados: FechamentoComErro): Promise<void> {
    await this.#prisma.tentativaProcessamento.update({
      where: { id: tentativaId },
      data: {
        estado: 'ERRO',
        erroCategoria: dados.categoria,
        erroDetalhe: dados.detalhe,
        duracaoMs: dados.duracaoMs,
        concluidaEm: dados.concluidaEm,
      },
    });
  }

  /**
   * A guarda que impede pagar duas vezes (RF-M12).
   *
   * Procura extração de sucesso cuja tentativa usou exatamente esta combinação
   * de prompt, hash, modelo e schema. Reprocessamento intencional muda a
   * combinação e não bate aqui; reentrega por lease expirado repete a
   * combinação e é barrada.
   */
  async jaProcessadoCom(chave: ChaveDeIdempotencia): Promise<boolean> {
    const quantidade = await this.#prisma.extracao.count({
      where: {
        documentoId: chave.documentoId,
        tentativa: {
          estado: 'SUCESSO',
          promptId: chave.promptId,
          promptHash: chave.promptHash,
          modeloSolicitado: chave.modelo,
          schemaVersao: chave.schemaVersao,
        },
      },
    });
    return quantidade > 0;
  }

  async marcarEmProcessamento(documentoId: string, agora: Date): Promise<void> {
    await this.#prisma.documento.update({
      where: { id: documentoId },
      data: { estado: 'EM_PROCESSAMENTO', atualizadoEm: agora, versao: { increment: 1 } },
    });
  }

  async concluirComSucesso(dados: ConclusaoComSucesso): Promise<void> {
    await this.#prisma.$transaction(async (tx) => {
      // Desmarcar antes de inserir: o índice único parcial não admite duas
      // vigentes nem por um instante dentro da transação.
      await tx.extracao.updateMany({
        where: { documentoId: dados.documentoId, vigente: true },
        data: { vigente: false },
      });

      const agregado = await tx.extracao.aggregate({
        where: { documentoId: dados.documentoId },
        _max: { versao: true },
      });

      await tx.extracao.create({
        data: {
          id: dados.extracaoId,
          documentoId: dados.documentoId,
          tentativaId: dados.tentativaId,
          versao: (agregado._max.versao ?? 0) + 1,
          vigente: true,
          origem: 'IA',
          tipoDocumento: dados.tipoDocumento,
          campos: dados.campos as Prisma.InputJsonValue,
          confiancaPorCampo: dados.confiancaPorCampo as Prisma.InputJsonValue,
          schemaVersao: dados.schemaVersao,
          criadaEm: dados.agora,
        },
      });

      await tx.documento.update({
        where: { id: dados.documentoId },
        data: {
          estado: dados.estado,
          tipoDetectado: dados.tipoDocumento,
          confiancaClassificacao: dados.confiancaClassificacao,
          confiancaMinimaCampos: dados.confiancaMinimaCampos,
          nomeProposto: dados.nomeProposto,
          destinoRoteamento: dados.destino,
          motivoRoteamento: dados.motivo,
          atualizadoEm: dados.agora,
          versao: { increment: 1 },
        },
      });

      if (dados.itemDeConferenciaId !== null && dados.motivo !== null) {
        await tx.itemConferencia.create({
          data: {
            id: dados.itemDeConferenciaId,
            documentoId: dados.documentoId,
            motivo: dados.motivo,
            estado: 'PENDENTE',
            criadoEm: dados.agora,
          },
        });
      }
    });
  }

  async concluirSemExtracao(dados: ConclusaoSemExtracao): Promise<void> {
    await this.#prisma.$transaction(async (tx) => {
      await tx.documento.update({
        where: { id: dados.documentoId },
        data: {
          estado: dados.estado,
          tipoDetectado: dados.tipoDocumento,
          confiancaClassificacao: dados.confiancaClassificacao,
          nomeProposto: dados.nomeProposto,
          destinoRoteamento: dados.destino,
          motivoRoteamento: dados.motivo,
          atualizadoEm: dados.agora,
          versao: { increment: 1 },
        },
      });

      if (dados.itemDeConferenciaId !== null && dados.motivo !== null) {
        await tx.itemConferencia.create({
          data: {
            id: dados.itemDeConferenciaId,
            documentoId: dados.documentoId,
            motivo: dados.motivo,
            estado: 'PENDENTE',
            criadoEm: dados.agora,
          },
        });
      }
    });
  }

  async extracaoVigente(documentoId: string): Promise<Extracao | null> {
    const linha = await this.#prisma.extracao.findFirst({
      where: { documentoId, vigente: true },
    });
    if (linha === null) return null;

    return {
      id: linha.id,
      documentoId: linha.documentoId,
      versao: linha.versao,
      vigente: linha.vigente,
      origem: linha.origem,
      tipoDocumento: linha.tipoDocumento,
      campos: linha.campos as Record<string, string | null>,
      confiancaPorCampo: linha.confiancaPorCampo as Record<string, number> | null,
      schemaVersao: linha.schemaVersao,
      criadaEm: linha.criadaEm,
    };
  }
}
