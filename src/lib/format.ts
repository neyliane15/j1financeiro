import { format, isValid, parse } from 'date-fns'
import { ptBR } from 'date-fns/locale'

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const num = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function toNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}

/** Formata número (ou string numérica do Postgres) como moeda BRL: "R$ 1.234,56". */
export function formatBRL(value: number | string | null | undefined): string {
  // Intl usa espaço não separável; normalizamos para espaço comum.
  return brl.format(toNumber(value)).replace(/\u00A0/g, ' ')
}

/** Formata número com 2 casas no padrão pt-BR, sem símbolo: "1.234,56". */
export function formatNumber(value: number | string | null | undefined, digits = 2): string {
  if (digits === 2) return num.format(toNumber(value))
  return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    toNumber(value),
  )
}

/** Formata percentual: 0.1234 -> "12,3%". */
export function formatPercent(value: number | null | undefined, digits = 1): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(toNumber(value))
}

/**
 * Converte 'yyyy-MM-dd' (ou timestamp ISO) em Date LOCAL, sem deslocamento de fuso.
 * `new Date('2026-01-01')` é UTC e vira 31/12 no Brasil — por isso fazemos o parse manual.
 */
export function parseISODate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  if (value instanceof Date) return isValid(value) ? value : null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.slice(0, 10))
  if (value.length <= 10 && m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    return isValid(d) ? d : null
  }
  const d = new Date(value)
  return isValid(d) ? d : null
}

/** 'yyyy-MM-dd' -> 'dd/MM/yyyy' (sem bug de fuso). Retorna '' para vazio e '—' não. */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return ''
  if (typeof value === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (m) return `${m[3]}/${m[2]}/${m[1]}`
  }
  const d = parseISODate(value)
  return d ? format(d, 'dd/MM/yyyy') : ''
}

/** Date -> 'yyyy-MM-dd' usando data local. */
export function toISODate(date: Date = new Date()): string {
  return format(date, 'yyyy-MM-dd')
}

/**
 * Hoje em 'yyyy-MM-dd' no fuso de Brasília (o mesmo "hoje" de public.today_br() no banco):
 * alertas "vence hoje", "em atraso" e o Resumo do dia não mudam se o computador estiver em outro fuso.
 */
export function todayISO(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return toISODate(new Date())
  }
}

/**
 * Converte texto digitado em número. Aceita "1.234,56", "1234,56", "1234.56",
 * "R$ 1.234,56", "-10". Retorna NaN se inválido e 0 para vazio.
 */
export function parseNumber(input: string | number | null | undefined): number {
  if (input === null || input === undefined) return 0
  if (typeof input === 'number') return input
  let s = input.trim().replace(/R\$\s?/i, '').replace(/\s/g, '')
  if (s === '') return 0
  const hasComma = s.includes(',')
  const hasDot = s.includes('.')
  if (hasComma && hasDot) {
    // o último separador é o decimal
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.')
    else s = s.replace(/,/g, '')
  } else if (hasComma) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (hasDot) {
    // "1.234" (milhar pt-BR) vs "1234.56" (decimal)
    const parts = s.split('.')
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].replace('-', '').length <= 3)) {
      s = s.replace(/\./g, '')
    }
  }
  if (!/^-?\d*(\.\d+)?$/.test(s) || s === '-' || s === '') return NaN
  return Number(s)
}

/** 'yyyy-MM-dd' | 'yyyy-MM' | Date -> "jan/26". */
export function monthLabel(value: string | Date): string {
  const d =
    typeof value === 'string'
      ? /^\d{4}-\d{2}$/.test(value)
        ? parse(value, 'yyyy-MM', new Date())
        : parseISODate(value)
      : value
  if (!d || !isValid(d)) return ''
  return format(d, 'MMM/yy', { locale: ptBR }).replace('.', '').toLowerCase()
}

/** 'yyyy-MM-dd' | Date -> "janeiro de 2026". */
export function monthLongLabel(value: string | Date): string {
  const d = typeof value === 'string' ? parseISODate(value.length === 7 ? `${value}-01` : value) : value
  if (!d) return ''
  return format(d, "MMMM 'de' yyyy", { locale: ptBR })
}
