import { buildCategoryTree } from '@/lib/categories'
import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowUpRight, RefreshCw } from 'lucide-react'
import { addMonths, differenceInCalendarMonths, format, parse, startOfMonth } from 'date-fns'
import type { QueryKey } from '@tanstack/react-query'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { cn } from '@/components/ui/cn'
import { getErrorMessage } from '@/lib/supabase'
import { monthLabel } from '@/lib/format'
import { useRpc, useTable } from '@/hooks/useSupabaseQuery'
import { ALL_START, periodBounds, type Period } from '@/hooks/usePeriod'
import type { Category, CategoryType, CashFlowProjectionRow } from '@/lib/types'

/** Converte numeric do PostgREST (number | string | null) em number. */
export function num(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

export function sumBy<T>(rows: readonly T[] | undefined, fn: (r: T) => unknown): number {
  if (!rows) return 0
  let t = 0
  for (const r of rows) t += num(fn(r))
  return Math.round(t * 100) / 100
}

/** Razão segura (null quando o denominador é 0). */
export function ratio(a: number, b: number): number | null {
  if (!b) return null
  return a / b
}

/**
 * Variação % entre períodos (ex.: 4.7 => 4,7%). Retorna null (badge oculta)
 * quando a comparação não faz sentido: base anterior zero/irrisória
 * (|base| < R$ 100 ou < 10% do valor atual, i.e. variação > 900% — típico de
 * período anterior sem histórico) ou troca de sinal (ex.: prejuízo -> lucro).
 */
export function changePct(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null
  const base = Math.abs(previous)
  if (base < 100 || base < Math.abs(current) * 0.1) return null
  if (current !== 0 && Math.sign(current) !== Math.sign(previous)) return null
  return ((current - previous) / base) * 100
}

/** Chaves de cache que dependem de lançamentos financeiros da empresa. */
export const FINANCE_KEYS: QueryKey[] = [
  ['rpc'],
  ['accounts_payable_view'],
  ['accounts_receivable_view'],
  ['cash_transactions'],
  ['empresa'],
  // V2: saldos por conta e sugestões de conciliação dependem dos lançamentos
  ['bank_account_balances_view'],
  ['rpc_reconciliation_suggestions'],
  // custos J1 na obra (contas a pagar / avulsos com centro de custo de obra)
  ['obra_costs_view'],
  ['clients_view'],
  // parcelas da Caixa da Obra recebidas no Contas a Receber entram no caixa
  ['client_cash_view'],
]

export const PAYMENT_METHODS = [
  'Pix',
  'Boleto',
  'Transferência',
  'Débito em conta',
  'Cartão de crédito',
  'Cartão de débito',
  'Dinheiro',
  'Cheque',
  'Débito automático',
] as const

/** Tick de eixo X para datas de mês ('yyyy-MM-dd'). */
export const monthTick = (v: string | number) => monthLabel(String(v))

/** Formatação compacta para eixos: R$ 12,3 mil. */
export function compactBRL(v: number): string {
  const abs = Math.abs(v)
  const sign = v < 0 ? '−' : ''
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
  return `${sign}${abs.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`
}

/** Período imediatamente anterior com a mesma quantidade de meses. */
export function previousPeriod(p: Period): Period {
  const s = parse(p.inicio, 'yyyy-MM', new Date())
  const e = parse(p.fim, 'yyyy-MM', new Date())
  const n = differenceInCalendarMonths(e, s) + 1
  return {
    inicio: format(addMonths(startOfMonth(s), -n), 'yyyy-MM'),
    fim: format(addMonths(startOfMonth(s), -1), 'yyyy-MM'),
  }
}

/** Categorias da empresa (opcionalmente filtradas por tipo). */
export function useCategories(type?: CategoryType) {
  const q = useTable<Category>('categories', { order: [{ column: 'name' }] })
  const data = useMemo(() => (type ? q.data?.filter((c) => c.type === type) : q.data) ?? [], [q.data, type])
  const tree = useMemo(() => buildCategoryTree(data), [data])
  return { ...q, data, tree }
}

/**
 * Fluxo de caixa mensal com saldo acumulado REAL (considerando todo o histórico anterior ao período):
 * busca desde ALL_START e recorta os meses do período.
 */
export function useCashFlowSeries(period: Period, projection = false) {
  const { start, end } = periodBounds(period)
  const allStart = periodBounds({ inicio: ALL_START < period.inicio ? ALL_START : period.inicio, fim: period.fim }).start
  const q = useRpc(projection ? 'rpc_cash_flow_projection' : 'rpc_cash_flow', { p_start: allStart, p_end: end })
  const result = useMemo(() => {
    const all = ((q.data ?? []) as CashFlowProjectionRow[]).map((r) => ({
      month: String(r.month).slice(0, 10),
      entradas: num(r.entradas),
      saidas: num(r.saidas),
      saldo: num(r.saldo),
      saldo_acumulado: num(r.saldo_acumulado),
      entradas_previstas: num(r.entradas_previstas),
      saidas_previstas: num(r.saidas_previstas),
    }))
    const rows = all.filter((r) => r.month >= start && r.month <= end)
    const before = all.filter((r) => r.month < start)
    const saldoInicial = before.length ? before[before.length - 1].saldo_acumulado : 0
    return { rows, saldoInicial }
  }, [q.data, start, end])
  return { ...q, ...result }
}

export type CashFlowSeriesRow = ReturnType<typeof useCashFlowSeries>['rows'][number]

/** Mensagem de erro amigável dentro de card, com botão "Tentar novamente". */
export function QueryError({
  error,
  onRetry,
  className,
  title = 'Não foi possível carregar os dados',
}: {
  error: unknown
  onRetry?: () => void
  className?: string
  title?: string
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-sub border border-negative/25 bg-negative/[0.06] px-6 py-8 text-center',
        className,
      )}
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-negative-soft text-negative">
        <AlertTriangle size={20} />
      </span>
      <div>
        <p className="font-medium text-fg">{title}</p>
        <p className="mt-1 max-w-md text-sm text-muted">{friendlyError(error)}</p>
      </div>
      {onRetry && (
        <Button size="sm" variant="outline" icon={<RefreshCw size={14} />} onClick={onRetry}>
          Tentar novamente
        </Button>
      )}
    </div>
  )
}

/** Traduz mensagens comuns do PostgREST/rede para português. */
export function friendlyError(err: unknown): string {
  const m = getErrorMessage(err)
  const l = m.toLowerCase()
  if (l.includes('failed to fetch') || l.includes('networkerror') || l.includes('network'))
    return 'Falha de conexão com o servidor. Verifique sua internet e tente novamente.'
  if (l.includes('jwt') || l.includes('permission denied') || l.includes('row-level security'))
    return 'Você não tem permissão para esta operação ou sua sessão expirou.'
  if (l.includes('violates check constraint')) return 'Algum valor informado é inválido (verifique valores e datas).'
  if (l.includes('violates foreign key')) return 'O registro está vinculado a outro dado e não pode ser alterado.'
  return m
}

/** Bloco de carregamento (skeleton). */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <span aria-hidden="true" style={style} className={cn('block animate-pulse rounded-xl bg-white/[0.06]', className)} />
  )
}

/** Card com skeleton de gráfico. */
export function ChartSkeleton({ height = 280 }: { height?: number }) {
  return (
    <div className="flex items-end gap-3 px-2" style={{ height }} aria-busy="true" aria-label="Carregando gráfico">
      {[40, 65, 50, 80, 55, 70, 45, 90].map((h, i) => (
        <div key={i} className="flex h-full flex-1 items-end">
          <Skeleton className="w-full rounded-[12px]" style={{ height: `${h}%` }} />
        </div>
      ))}
    </div>
  )
}

/** Skeleton de tabela. */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-2" aria-busy="true" aria-label="Carregando tabela">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  )
}

/** Mini-KPI estilo FinPoint (sub-card com traço colorido). */
export function MiniStat({
  label,
  value,
  tone = 'brand',
  hint,
  loading,
  valueClassName,
}: {
  label: ReactNode
  value: ReactNode
  tone?: 'brand' | 'green' | 'yellow' | 'white' | 'red'
  hint?: ReactNode
  loading?: boolean
  valueClassName?: string
}) {
  const bar = {
    brand: 'bg-brand',
    green: 'bg-positive',
    yellow: 'bg-yellow',
    white: 'bg-white',
    red: 'bg-negative',
  }[tone]
  return (
    <Card variant="subtle" className="flex min-w-0 flex-col justify-between gap-3">
      <span className="inline-flex items-center gap-2 text-xs text-muted">
        <span className={cn('h-3 w-[2px] rounded-full', bar)} />
        {label}
      </span>
      {loading ? (
        <Skeleton className="h-7 w-28" />
      ) : (
        <span className={cn('truncate text-[17px] font-medium tabular-nums tracking-tight sm:text-xl', valueClassName)}>{value}</span>
      )}
      {hint && <span className="text-[11px] text-muted">{hint}</span>}
    </Card>
  )
}

/** Legenda simples para gráficos. */
export function ChartLegend({ items }: { items: { label: string; color: string; line?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((i) => (
        <li key={i.label} className="inline-flex items-center gap-1.5">
          <span
            className={cn(i.line ? 'h-[3px] w-4 rounded-full' : 'h-2.5 w-2.5 rounded-full')}
            style={{ background: i.color }}
          />
          {i.label}
        </li>
      ))}
    </ul>
  )
}

/** Link com aparência de botão redondo (↗) — evita <button> dentro de <a>. */
export function IconLink({ to, label, icon, className }: { to: string; label: string; icon?: ReactNode; className?: string }) {
  return (
    <Link
      to={to}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge text-fg transition-colors hover:bg-hover',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60',
        className,
      )}
    >
      {icon ?? <ArrowUpRight size={16} />}
    </Link>
  )
}

/** "janeiro de 2026" -> "Janeiro de 2026" */
export const capFirst = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t)
