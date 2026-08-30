/**
 * Gera o nome padronizado proposto para o arquivo.
 *
 * O modelo NÃO propõe o nome — ele devolve campos, e quem monta o nome é esta
 * função determinística (ADR-009). Formato de nome é convenção do escritório,
 * portanto determinístico por definição; delegá-lo a um modelo probabilístico
 * seria usar a ferramenta errada e ainda pagar por isso.
 *
 * O ganho decisivo é a reversibilidade: o padrão real do escritório não foi
 * informado (HIPÓTESE H1), e mudar o padrão aqui é mudar uma constante e
 * reprocessar — sem tocar em prompt, sem chamar o fornecedor, sem custo.
 *
 * Formato: {data}_{SIGLA}_{campos...}.{extensão}
 *   2026-07-15_COMPROVANTE-RESIDENCIA_12345678909_MARIA-SOUZA.jpg
 */

import type { TipoDocumento } from './tipo-documento.js';
import { CATALOGO, ehTipoConhecido } from './tipo-documento.js';

export interface EntradaDoNome {
  readonly tipo: TipoDocumento;
  readonly campos: Readonly<Record<string, string | null | undefined>>;
  /**
   * Usada quando o documento não tem campo de data ou ele veio ilegível.
   * Entra por parâmetro porque o domínio não lê o relógio (AGENTS.md §3).
   */
  readonly dataDeReferencia: Date;
  /** Último recurso para que o nome nunca saia vazio. */
  readonly idDocumento: string;
  /** Sem o ponto. Derivada do tipo detectado do arquivo, nunca do nome enviado. */
  readonly extensao: string;
}

/** Nomes que o Windows recusa, mesmo com extensão. */
const RESERVADOS_WINDOWS = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

const COMPRIMENTO_MAXIMO = 120;
const COMPRIMENTO_MAXIMO_POR_PARTE = 40;

/**
 * Remove acentos, força maiúsculas e troca tudo que não é alfanumérico por
 * hífen. Resultado: seguro em qualquer sistema de arquivos e estável entre
 * documentos.
 */
export function normalizar(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Aceita `AAAA-MM-DD` e `DD/MM/AAAA`, que são os formatos que aparecem em
 * documento brasileiro. Devolve `null` para qualquer outra coisa — inclusive
 * data impossível como 31/02, que `new Date` aceitaria em silêncio.
 */
export function interpretarData(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const texto = valor.trim();

  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto);
  const brasileiro = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);

  let ano: string, mes: string, dia: string;
  if (iso) {
    [, ano = '', mes = '', dia = ''] = iso;
  } else if (brasileiro) {
    [, dia = '', mes = '', ano = ''] = brasileiro;
  } else {
    return null;
  }

  const n = (s: string) => Number.parseInt(s, 10);
  const data = new Date(Date.UTC(n(ano), n(mes) - 1, n(dia)));
  const valida =
    data.getUTCFullYear() === n(ano) &&
    data.getUTCMonth() === n(mes) - 1 &&
    data.getUTCDate() === n(dia);

  return valida ? `${ano}-${mes}-${dia}` : null;
}

function comoDataIso(data: Date): string {
  return data.toISOString().slice(0, 10);
}

function extensaoSegura(extensao: string): string {
  const limpa = extensao.replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return limpa || 'bin';
}

export function gerarNomePadronizado(entrada: EntradaDoNome): string {
  const spec = ehTipoConhecido(entrada.tipo) ? CATALOGO[entrada.tipo] : null;
  const sigla = spec ? spec.sigla : 'DESCONHECIDO';

  const dataDoCampo = spec?.campoDeData
    ? interpretarData(entrada.campos[spec.campoDeData])
    : null;
  const data = dataDoCampo ?? comoDataIso(entrada.dataDeReferencia);

  const partes: string[] = [];
  for (const campo of spec?.camposDoNome ?? []) {
    const valor = entrada.campos[campo];
    if (valor === null || valor === undefined || valor.trim() === '') {
      // Marcador explícito em vez de omissão silenciosa: um nome que esconde a
      // ausência do CPF gera erro de arquivamento que ninguém percebe.
      partes.push(`SEM-${normalizar(campo)}`);
      continue;
    }
    const normalizado = normalizar(valor).slice(0, COMPRIMENTO_MAXIMO_POR_PARTE).replace(/-$/, '');
    partes.push(normalizado || `SEM-${normalizar(campo)}`);
  }

  // Sem campos no nome (tipo desconhecido, por exemplo), o id garante unicidade
  // e o nome nunca sai vazio.
  if (partes.length === 0) partes.push(normalizar(entrada.idDocumento));

  let base = [data, sigla, ...partes].join('_').slice(0, COMPRIMENTO_MAXIMO).replace(/[-_]+$/, '');

  if (RESERVADOS_WINDOWS.has(base.toUpperCase())) base = `${base}-DOC`;

  return `${base}.${extensaoSegura(entrada.extensao)}`;
}
