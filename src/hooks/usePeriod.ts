import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { addMonths, endOfMonth, format, isValid, parse, startOfMonth, startOfYear, subMonths } from 'date-fns'
import { monthLabel } from '@/lib/format'

/** Mês no formato 'YYYY-MM' */
export type MonthKey = string

export interface Period {
  /** 'YYYY-MM' */
  inicio: MonthKey
  /** 'YYYY-MM' */
  fim: MonthKey
}

export interface UsePeriodResult extends Period {
  /** primeiro dia do mês inicial 'yyyy-MM-dd' (p_start das RPCs) */
  start: string
  /** último dia do mês final 'yyyy-MM-dd' (p_end das RPCs) */
  end: string
  /** meses do intervalo em 'YYYY-MM' */
  months: MonthKey[]
  /** ex.: "jan/26 – jun/26" */
  label: string
  setPeriod: (p: Period) => void
}

const RE = /^\d{4}-\d{2}$/

function parseMonth(v: string | null): Date | null {
  if (!v || !RE.test(v)) return null
  const d = parse(v, 'yyyy-MM', new Date())
  return isValid(d) ? d : null
}

export const toMonthKey = (d: Date): MonthKey => format(d, 'yyyy-MM')

/** Período padrão: últimos 6 meses incluindo o atual. */
export function defaultPeriod(today = new Date()): Period {
  return { inicio: toMonthKey(subMonths(startOfMonth(today), 5)), fim: toMonthKey(today) }
}

export type PeriodPreset = '1M' | '3M' | '6M' | '1A' | 'ALL'

/** Início usado pelo preset "Tudo". */
export const ALL_START: MonthKey = '2020-01'

/** 1M = mês atual; 3M/6M = últimos N meses (incluindo o atual); 1A = últimos 12 meses; ALL = desde ALL_START. */
export function presetPeriod(preset: PeriodPreset, today = new Date()): Period {
  const fim = toMonthKey(today)
  switch (preset) {
    case '1M':
      return { inicio: fim, fim }
    case '3M':
      return { inicio: toMonthKey(subMonths(today, 2)), fim }
    case '6M':
      return defaultPeriod(today)
    case '1A':
      return { inicio: toMonthKey(subMonths(today, 11)), fim }
    case 'ALL':
      return { inicio: ALL_START, fim }
  }
}

/** Retorna o preset que corresponde ao período (ou null se personalizado). */
export function matchPreset(p: Period, today = new Date()): PeriodPreset | null {
  const all: PeriodPreset[] = ['1M', '3M', '6M', '1A', 'ALL']
  return all.find((k) => {
    const q = presetPeriod(k, today)
    return q.inicio === p.inicio && q.fim === p.fim
  }) ?? null
}

/** Ano corrente (jan até o mês atual). */
export function thisYearPeriod(today = new Date()): Period {
  return { inicio: toMonthKey(startOfYear(today)), fim: toMonthKey(today) }
}

export function periodBounds(p: Period) {
  const s = parseMonth(p.inicio) ?? new Date()
  const e = parseMonth(p.fim) ?? new Date()
  const months: MonthKey[] = []
  for (let d = startOfMonth(s); d <= e; d = addMonths(d, 1)) months.push(toMonthKey(d))
  return {
    start: format(startOfMonth(s), 'yyyy-MM-dd'),
    end: format(endOfMonth(e), 'yyyy-MM-dd'),
    months,
  }
}

/**
 * Período compartilhado via querystring `?inicio=YYYY-MM&fim=YYYY-MM`.
 * Default: últimos 6 meses. Se inicio > fim, os valores são trocados.
 */
export function usePeriod(): UsePeriodResult {
  const [params, setParams] = useSearchParams()
  const rawInicio = params.get('inicio')
  const rawFim = params.get('fim')

  const period = useMemo<Period>(() => {
    const def = defaultPeriod()
    let inicio = parseMonth(rawInicio) ? rawInicio! : def.inicio
    let fim = parseMonth(rawFim) ? rawFim! : def.fim
    if (inicio > fim) [inicio, fim] = [fim, inicio]
    return { inicio, fim }
  }, [rawInicio, rawFim])

  const setPeriod = useCallback(
    (p: Period) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          const [a, b] = p.inicio <= p.fim ? [p.inicio, p.fim] : [p.fim, p.inicio]
          next.set('inicio', a)
          next.set('fim', b)
          return next
        },
        { replace: true },
      )
    },
    [setParams],
  )

  return useMemo(() => {
    const b = periodBounds(period)
    const label =
      period.inicio === period.fim
        ? monthLabel(period.inicio)
        : `${monthLabel(period.inicio)} – ${monthLabel(period.fim)}`
    return { ...period, ...b, label, setPeriod }
  }, [period, setPeriod])
}
