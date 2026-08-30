/**
 * Adaptador PostgreSQL do `DocumentoRepositorio`.
 *
 * A decisão de projeto que este arquivo materializa: a unicidade do hash é
 * resolvida pelo BANCO, não pela aplicação (RNF-42, ADR-007).
 *
 * O `INSERT ... ON CONFLICT DO NOTHING RETURNING` não é esperteza de SQL — é
 * necessidade. A alternativa natural em Prisma seria `create()` dentro de
 * try/catch, capturando a violação de unicidade; isso NÃO funciona em
 * PostgreSQL, porque uma violação de constraint aborta a transação inteira, e
 * qualquer comando seguinte falharia com "current transaction is aborted".
 * Seria preciso um SAVEPOINT por tentativa. `ON CONFLICT` resolve o mesmo
 * problema sem abortar nada, em uma única ida ao banco.
 */

import type { Documento, Recebimento } from '../../domain/documento.js';
import type {
  DocumentoRepositorio,
  FiltroDeListagem,
  PaginaDeDocumentos,
  EntradaDoRegistro,
  ResultadoDoRegistro,
} from '../../ports/documento-repositorio.js';
import type { PrismaClient } from './cliente.js';
import { paraDominio, paraDominioRecebimento } from './mapeadores.js';

export class PostgresDocumentoRepositorio implements DocumentoRepositorio {
  readonly #prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.#prisma = prisma;
  }

  async registrarRecebimento(entrada: EntradaDoRegistro): Promise<ResultadoDoRegistro> {
    const { candidato, recebimento, tarefa } = entrada;

    return this.#prisma.$transaction(async (tx) => {
      // Uma ida ao banco decide criação e duplicata. Se o hash já existe,
      // nenhuma linha volta — e nada é abortado.
      const inseridos = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO "documento" (
          "id", "hash_conteudo", "nome_original", "mime_type", "tamanho_bytes",
          "chave_armazenamento", "estado", "prioridade", "versao",
          "criado_em", "atualizado_em"
        ) VALUES (
          ${candidato.id}, ${candidato.hashConteudo}, ${candidato.nomeOriginal},
          ${candidato.mimeType}, ${BigInt(candidato.tamanhoBytes)},
          ${candidato.chaveArmazenamento}, 'RECEBIDO'::"EstadoDocumento",
          ${candidato.prioridade}, ${candidato.versao},
          ${candidato.criadoEm}, ${candidato.atualizadoEm}
        )
        ON CONFLICT ("hash_conteudo") DO NOTHING
        RETURNING "id"
      `;

      const criado = inseridos.length > 0;

      const linha = await tx.documento.findUniqueOrThrow({
        where: { hashConteudo: candidato.hashConteudo },
      });

      await tx.recebimento.create({
        data: {
          id: recebimento.id,
          documentoId: linha.id,
          canal: recebimento.canal,
          referenciaExterna: recebimento.referenciaExterna,
          chaveIdempotencia: recebimento.chaveIdempotencia,
          nomeArquivoEnviado: recebimento.nomeArquivoEnviado,
          // Este envio caiu na deduplicação? É por envio, não por documento.
          foiDuplicata: !criado,
          recebidoPor: recebimento.recebidoPor,
          recebidoEm: recebimento.recebidoEm,
        },
      });

      // Só documento novo gera trabalho. É exatamente aqui que a deduplicação
      // deixa de ser elegância e vira dinheiro não gasto com o fornecedor.
      if (criado) {
        await tx.tarefa.create({
          data: {
            id: tarefa.id,
            documentoId: linha.id,
            estado: 'PENDENTE',
            visivelEm: tarefa.visivelEm,
            correlationId: tarefa.correlationId,
          },
        });
      }

      const documento = paraDominio(linha);

      if (criado) {
        return { situacao: 'CRIADO', documento, totalDeRecebimentos: 1 };
      }

      const totalDeRecebimentos = await tx.recebimento.count({
        where: { documentoId: linha.id },
      });

      return { situacao: 'DUPLICATA', documento, totalDeRecebimentos };
    });
  }

  async listar(filtro: FiltroDeListagem): Promise<PaginaDeDocumentos> {
    const onde: Record<string, unknown> = {};

    if (filtro.estados.length > 0) onde.estado = { in: filtro.estados };
    if (filtro.tipos.length > 0) onde.tipoDetectado = { in: filtro.tipos };
    if (filtro.destino !== null) onde.destinoRoteamento = filtro.destino;

    if (filtro.de !== null || filtro.ate !== null) {
      onde.criadoEm = {
        ...(filtro.de !== null ? { gte: filtro.de } : {}),
        ...(filtro.ate !== null ? { lte: filtro.ate } : {}),
      };
    }

    // Keyset: (criadoEm, id) estritamente menor que a ultima chave lida. O
    // Prisma nao expressa comparacao de tupla, entao o OR abaixo faz o mesmo
    // papel, usando o indice (criado_em DESC, id DESC).
    if (filtro.apos !== null) {
      onde.OR = [
        { criadoEm: { lt: filtro.apos.criadoEm } },
        { criadoEm: filtro.apos.criadoEm, id: { lt: filtro.apos.id } },
      ];
    }

    // Uma linha a mais que o limite: e assim que se sabe que ha proxima pagina
    // sem contar o conjunto inteiro, o que seria caro e estaria errado no
    // instante seguinte (docs/06, regra 2 da listagem).
    const linhas = await this.#prisma.documento.findMany({
      where: onde,
      orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
      take: filtro.limite + 1,
    });

    return {
      itens: linhas.slice(0, filtro.limite).map(paraDominio),
      temMais: linhas.length > filtro.limite,
    };
  }

  async buscarPorId(id: string): Promise<Documento | null> {
    const linha = await this.#prisma.documento.findUnique({ where: { id } });
    return linha === null ? null : paraDominio(linha);
  }

  async buscarPorHash(hashConteudo: string): Promise<Documento | null> {
    const linha = await this.#prisma.documento.findUnique({ where: { hashConteudo } });
    return linha === null ? null : paraDominio(linha);
  }

  async listarRecebimentos(documentoId: string): Promise<readonly Recebimento[]> {
    const linhas = await this.#prisma.recebimento.findMany({
      where: { documentoId },
      orderBy: { recebidoEm: 'asc' },
    });
    return linhas.map(paraDominioRecebimento);
  }

  async buscarPorChaveDeIdempotencia(chave: string): Promise<Recebimento | null> {
    const linha = await this.#prisma.recebimento.findFirst({
      where: { chaveIdempotencia: chave },
    });
    return linha === null ? null : paraDominioRecebimento(linha);
  }
}
