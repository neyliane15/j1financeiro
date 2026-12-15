import { differenceInCalendarDays, intervalToDuration } from 'date-fns'
import { parseISODate } from '@/lib/format'

/** Remove acentos e baixa a caixa (para buscas). */
export function normalizeText(t: string | null | undefined): string {
  return (t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

/** true se todos os termos da busca aparecem em algum dos campos. */
export function matchesSearch(query: string, ...fields: (string | null | undefined)[]): boolean {
  const q = normalizeText(query)
  if (!q) return true
  const hay = normalizeText(fields.filter(Boolean).join(' '))
  return q.split(/\s+/).every((term) => hay.includes(term))
}

/** Iniciais para avatar. */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

/** Percentual seguro (0..∞) de a sobre b. */
export function pct(a: number, b: number): number {
  return b > 0 ? (a / b) * 100 : 0
}

/** Arredonda para 2 casas evitando erros de ponto flutuante. */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** Slug simples para nomes de arquivo. */
export function slugify(t: string): string {
  return normalizeText(t)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'arquivo'
}

/** Formata CPF (11 dígitos) ou CNPJ (14 dígitos) enquanto digita. */
export function formatDocument(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 14)
  if (d.length <= 11) {
    return d
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2')
  }
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d{1,2})$/, '$1-$2')
}

/** Valida tamanho de CPF/CNPJ (vazio é válido: campo opcional). */
export function isValidDocumentLength(doc: string): boolean {
  const d = doc.replace(/\D/g, '')
  return d.length === 0 || d.length === 11 || d.length === 14
}

/** Formata telefone brasileiro (10 ou 11 dígitos). */
export function formatPhone(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 11)
  if (d.length <= 2) return d.length ? `(${d}` : ''
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** "245 dias", "8 meses e 12 dias", "1 ano e 2 meses". */
export function durationLabel(start: string | null, end: string | null): string | null {
  const a = parseISODate(start)
  const b = parseISODate(end)
  if (!a || !b || b < a) return null
  const days = differenceInCalendarDays(b, a)
  if (days < 60) return `${days} dia${days === 1 ? '' : 's'}`
  const d = intervalToDuration({ start: a, end: b })
  const parts: string[] = []
  if (d.years) parts.push(`${d.years} ano${d.years > 1 ? 's' : ''}`)
  if (d.months) parts.push(`${d.months} ${d.months > 1 ? 'meses' : 'mês'}`)
  if (!d.years && d.days) parts.push(`${d.days} dia${d.days > 1 ? 's' : ''}`)
  return parts.join(' e ')
}

