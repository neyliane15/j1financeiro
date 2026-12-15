import { addDays, differenceInCalendarDays, format } from 'date-fns'
import { parseISODate } from '@/lib/format'

/** Situação de vencimento de uma conta em aberto (CONTRATO_V2 §7/§8). */
export interface DueInfo {
  /** em aberto e vence hoje */
  venceHoje: boolean
  /** dias de atraso (> 0 só para vencidas em aberto) */
  diasAtraso: number
  /** em aberto e vence de amanhã até +7 dias */
  proximos7: boolean
}

export function addDaysISO(iso: string, days: number): string {
  const d = parseISODate(iso) ?? new Date()
  return format(addDays(d, days), 'yyyy-MM-dd')
}

/**
 * Usa vence_hoje/dias_atraso da view quando vierem do backend; senão calcula pela data de hoje.
 */
export function dueInfo(
  r: { due_date: string; settled: boolean; vence_hoje?: boolean | null; dias_atraso?: number | null },
  today: string,
): DueInfo {
  if (r.settled) return { venceHoje: false, diasAtraso: 0, proximos7: false }
  const due = r.due_date.slice(0, 10)
  const venceHoje = typeof r.vence_hoje === 'boolean' ? r.vence_hoje : due === today
  let diasAtraso: number
  if (r.dias_atraso !== undefined && r.dias_atraso !== null && Number.isFinite(Number(r.dias_atraso))) {
    diasAtraso = Math.max(0, Number(r.dias_atraso))
  } else {
    const a = parseISODate(due)
    const b = parseISODate(today)
    diasAtraso = a && b ? Math.max(0, differenceInCalendarDays(b, a)) : 0
  }
  const proximos7 = due > today && due <= addDaysISO(today, 7)
  return { venceHoje, diasAtraso, proximos7 }
}

/** "há 1 dia" / "há N dias" */
export function atrasoLabel(dias: number): string {
  return `há ${dias} ${dias === 1 ? 'dia' : 'dias'}`
}
