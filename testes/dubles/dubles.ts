/**
 * Dublês em memória das portas.
 *
 * Vivem em `testes/` e não em `src/`, de propósito: são código de teste e não
 * podem ser embarcados no artefato de produção. O mock do EXTRATOR é o caso
 * oposto — ele é código de produção, porque o MVP roda com ele por decisão do
 * enunciado — e por isso mora em `src/infrastructure/extrator/`.
 */

import { Readable } from 'node:stream';

import type { Documento, Recebimento } from '../../src/domain/documento.js';
import type {
  ArmazenamentoDeArquivos,
  ArquivoRecebido,
  OpcoesDeRecebimento,
} from '../../src/ports/armazenamento-de-arquivos.js';
import type {
  DocumentoRepositorio,
  FiltroDeListagem,
  PaginaDeDocumentos,
  EntradaDoRegistro,
  ResultadoDoRegistro,
} from '../../src/ports/documento-repositorio.js';
import type { GeradorDeId } from '../../src/ports/gerador-de-id.js';
import type { DadosDoEvento, NivelDeLog, Registrador } from '../../src/ports/registrador.js';
import type { EventoParaAuditar, RegistroDeAuditoria } from '../../src/ports/registro-de-auditoria.js';
import type { Relogio } from '../../src/ports/relogio.js';

// ─── Relógio ────────────────────────────────────────────────────────────────

export class RelogioFixo implements Relogio {
  #instante: Date;

  constructor(instante: Date = new Date('2026-08-30T12:00:00Z')) {
    this.#instante = instante;
  }

  agora(): Date {
    return this.#instante;
  }

  avancar(ms: number): void {
    this.#instante = new Date(this.#instante.getTime() + ms);
  }
}

// ─── Identificadores ────────────────────────────────────────────────────────

/** Sequencial e previsível: o teste pode afirmar sobre ids sem ficar frágil. */
export class GeradorSequencial implements GeradorDeId {
  #proximo = 1;
  readonly #prefixo: string;

  constructor(prefixo = 'id') {
    this.#prefixo = prefixo;
  }

  gerar(): string {
    return `${this.#prefixo}-${String(this.#proximo++).padStart(3, '0')}`;
  }
}

// ─── Log ────────────────────────────────────────────────────────────────────

export interface EventoRegistrado {
  readonly nivel: NivelDeLog;
  readonly evento: string;
  readonly dados: DadosDoEvento;
}

/**
 * Guarda os eventos para que os testes possam afirmar sobre o que foi logado —
 * e, mais importante, sobre o que NÃO foi (RF-M21, CA11).
 */
export class RegistradorEmMemoria implements Registrador {
  readonly eventos: EventoRegistrado[] = [];
  readonly #contexto: DadosDoEvento;

  constructor(contexto: DadosDoEvento = {}, eventos?: EventoRegistrado[]) {
    this.#contexto = contexto;
    if (eventos) this.eventos = eventos;
  }

  registrar(nivel: NivelDeLog, evento: string, dados: DadosDoEvento = {}): void {
    this.eventos.push({ nivel, evento, dados: { ...this.#contexto, ...dados } });
  }

  com(contexto: DadosDoEvento): Registrador {
    return new RegistradorEmMemoria({ ...this.#contexto, ...contexto }, this.eventos);
  }

  nomes(): string[] {
    return this.eventos.map((e) => e.evento);
  }

  /** Tudo que foi logado, achatado num texto — para varredura por sentinelas. */
  tudoComoTexto(): string {
    return JSON.stringify(this.eventos);
  }
}

// ─── Armazenamento ──────────────────────────────────────────────────────────

export class ArmazenamentoEmMemoria implements ArmazenamentoDeArquivos {
  readonly temporarios = new Map<string, Buffer>();
  readonly definitivos = new Map<string, Buffer>();
  readonly descartados: string[] = [];

  #proximo = 1;
  /** Forçado quando o teste quer simular um tipo que o detector não reconhece. */
  mimeTypeDetectado: string | null = 'image/jpeg';

  async receber(fluxo: Readable, opcoes: OpcoesDeRecebimento): Promise<ArquivoRecebido> {
    const pedacos: Buffer[] = [];
    let total = 0;
    let excedeu = false;

    for await (const pedaco of fluxo) {
      const buffer = Buffer.from(pedaco as Buffer);
      total += buffer.length;
      if (total > opcoes.tamanhoMaximoBytes) {
        excedeu = true;
        break;
      }
      pedacos.push(buffer);
    }

    const conteudo = Buffer.concat(pedacos);
    const referencia = `tmp-${this.#proximo++}`;
    this.temporarios.set(referencia, conteudo);

    return {
      // Hash determinístico e sem `node:crypto`: o dublê não precisa ser real,
      // precisa ser estável. Conteúdos iguais dão hashes iguais.
      hashConteudo: hashSimulado(conteudo),
      tamanhoBytes: conteudo.length,
      mimeTypeDetectado: conteudo.length === 0 ? null : this.mimeTypeDetectado,
      referenciaTemporaria: referencia,
      excedeuLimite: excedeu,
    };
  }

  async efetivar(referenciaTemporaria: string, chave: string): Promise<void> {
    const conteudo = this.temporarios.get(referenciaTemporaria);
    if (conteudo === undefined) throw new Error(`temporário inexistente: ${referenciaTemporaria}`);
    this.definitivos.set(chave, conteudo);
    this.temporarios.delete(referenciaTemporaria);
  }

  async descartar(referenciaTemporaria: string): Promise<void> {
    this.temporarios.delete(referenciaTemporaria);
    this.descartados.push(referenciaTemporaria);
  }

  async ler(chave: string): Promise<Readable> {
    const conteudo = this.definitivos.get(chave);
    if (conteudo === undefined) throw new Error(`chave inexistente: ${chave}`);
    return Readable.from([conteudo]);
  }

  async existe(chave: string): Promise<boolean> {
    return this.definitivos.has(chave);
  }
}

function hashSimulado(conteudo: Buffer): string {
  let a = 0x811c9dc5;
  for (const byte of conteudo) {
    a ^= byte;
    a = Math.imul(a, 0x01000193) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}`.repeat(8).slice(0, 64);
}

// ─── Repositório ────────────────────────────────────────────────────────────

/**
 * Reproduz a propriedade que importa do adaptador real: a unicidade do hash é
 * decidida DENTRO do repositório, e a duplicata é um resultado, não um erro.
 */
export class RepositorioEmMemoria implements DocumentoRepositorio {
  readonly documentos = new Map<string, Documento>();
  readonly recebimentos: Recebimento[] = [];
  readonly tarefasEnfileiradas: string[] = [];
  /** Ultimo filtro recebido, para o teste afirmar sobre limites e repasses. */
  ultimoFiltro: FiltroDeListagem | null = null;

  async registrarRecebimento(entrada: EntradaDoRegistro): Promise<ResultadoDoRegistro> {
    const existente = [...this.documentos.values()].find(
      (d) => d.hashConteudo === entrada.candidato.hashConteudo,
    );

    const alvo = existente ?? entrada.candidato;
    if (existente === undefined) {
      this.documentos.set(alvo.id, alvo);
      // Só o documento novo gera trabalho — é aqui que a duplicata deixa de
      // custar dinheiro.
      this.tarefasEnfileiradas.push(entrada.tarefa.id);
    }

    this.recebimentos.push({
      ...entrada.recebimento,
      documentoId: alvo.id,
      foiDuplicata: existente !== undefined,
    });

    const total = this.recebimentos.filter((r) => r.documentoId === alvo.id).length;

    return existente === undefined
      ? { situacao: 'CRIADO', documento: alvo, totalDeRecebimentos: 1 }
      : { situacao: 'DUPLICATA', documento: alvo, totalDeRecebimentos: total };
  }

  async listar(filtro: FiltroDeListagem): Promise<PaginaDeDocumentos> {
    this.ultimoFiltro = filtro;
    let itens = [...this.documentos.values()];

    if (filtro.estados.length > 0) itens = itens.filter((d) => filtro.estados.includes(d.estado));
    if (filtro.tipos.length > 0) {
      itens = itens.filter((d) => d.tipoDetectado !== null && filtro.tipos.includes(d.tipoDetectado));
    }

    itens.sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime() || b.id.localeCompare(a.id));

    if (filtro.apos !== null) {
      const apos = filtro.apos;
      itens = itens.filter(
        (d) =>
          d.criadoEm.getTime() < apos.criadoEm.getTime() ||
          (d.criadoEm.getTime() === apos.criadoEm.getTime() && d.id < apos.id),
      );
    }

    return { itens: itens.slice(0, filtro.limite), temMais: itens.length > filtro.limite };
  }

  async buscarPorId(id: string): Promise<Documento | null> {
    return this.documentos.get(id) ?? null;
  }

  async buscarPorHash(hashConteudo: string): Promise<Documento | null> {
    return [...this.documentos.values()].find((d) => d.hashConteudo === hashConteudo) ?? null;
  }

  async listarRecebimentos(documentoId: string): Promise<readonly Recebimento[]> {
    return this.recebimentos.filter((r) => r.documentoId === documentoId);
  }

  async buscarPorChaveDeIdempotencia(chave: string): Promise<Recebimento | null> {
    return this.recebimentos.find((r) => r.chaveIdempotencia === chave) ?? null;
  }
}

// ─── Auditoria ──────────────────────────────────────────────────────────────

/**
 * Guarda os eventos auditados para que os testes possam afirmar sobre eles —
 * e para deixar visível a diferença em relação ao log: aqui dado pessoal é
 * legítimo, lá não é.
 */
export class AuditoriaEmMemoria implements RegistroDeAuditoria {
  readonly eventos: EventoParaAuditar[] = [];

  async registrar(evento: EventoParaAuditar): Promise<void> {
    this.eventos.push(evento);
  }

  acoes(): string[] {
    return this.eventos.map((e) => e.acao);
  }
}
