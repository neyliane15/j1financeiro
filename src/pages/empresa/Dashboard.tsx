import { useMemo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, CalendarClock, ChevronRight, RefreshCw, Sparkles } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { differenceInCalendarDays } from 'date-fns'
import { Card, CardHeader, ChartTooltip, EmptyState, Gauge, IconButton, TrendBadge, cn } from '@/components/ui'
import {
  IconLink,
  MiniStat,
  QueryError,
  Skeleton,
  changePct,
  compactBRL,
  monthTick,
  num,
  previousPeriod,
  ratio,
  sumBy,
  useCashFlowSeries,
} from '@/components/empresa/shared'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate, formatPercent, monthLongLabel, parseISODate, todayISO } from '@/lib/format'
import { matchPreset, periodBounds, presetPeriod, usePeriod, type PeriodPreset } from '@/hooks/usePeriod'
import { unwrap, useRpc } from '@/hooks/useSupabaseQuery'
import { useAuth } from '@/contexts/AuthContext'
import { applyUnitFilter, useBusinessUnit } from '@/hooks/useBusinessUnit'
import { BusinessUnitSwitcher } from '@/components/empresa/BusinessUnitSwitcher'
import { AttentionStrip, DailySummaryModal } from '@/components/empresa/alerts'
import { TopSuppliersCard } from '@/components/ranking/TopSuppliersCard'
import { DRE_GROUP_LABEL, type DreGroup } from '@/lib/types'

const EXPENSE_GROUPS: DreGroup[] = ['custos', 'despesas_operacionais', 'deducoes', 'impostos', 'despesas_financeiras']
const BAR_STYLES = [
  { fill: 'bg-brand', text: 'text-white' },
  { fill: 'bg-yellow', text: 'text-ink' },
  { fill: 'bg-white', text: 'text-ink' },
  { fill: 'bg-brand/70', text: 'text-white' },
  { fill: 'bg-yellow/70', text: 'text-ink' },
]

export default function Dashboard() {
  const period = usePeriod()
  const args = { p_start: period.start, p_end: period.end }
  const dash = useRpc('rpc_company_dashboard', {})
  const dre = useRpc('rpc_dre_summary', args)
  const prev = periodBounds(previousPeriod(period))
  const prevDre = useRpc('rpc_dre_summary', { p_start: prev.start, p_end: prev.end })
  const detail = useRpc('rpc_dre', args)
  const flow = useCashFlowSeries(period)
  const upcoming = useUpcoming()

  const resultado = sumBy(dre.data, (r) => r.resultado_liquido)
  const receitaBruta = sumBy(dre.data, (r) => r.receita_bruta)
  const prevResultado = sumBy(prevDre.data, (r) => r.resultado_liquido)
  const margem = ratio(resultado, receitaBruta)
  const caixaPeriodo = sumBy(flow.rows, (r) => r.saldo)
  const saldoFinal = flow.rows.length ? flow.rows[flow.rows.length - 1].saldo_acumulado : flow.saldoInicial

  const composicao = useMemo(() => {
    const totals = new Map<DreGroup, number>()
    for (const r of detail.data ?? []) {
      if (!EXPENSE_GROUPS.includes(r.dre_group)) continue
      totals.set(r.dre_group, (totals.get(r.dre_group) ?? 0) + num(r.total))
    }
    const total = [...totals.values()].reduce((a, b) => a + b, 0)
    return {
      total,
      items: EXPENSE_GROUPS.filter((g) => (totals.get(g) ?? 0) > 0)
        .map((g) => ({ group: g, value: totals.get(g) ?? 0, pct: total ? (totals.get(g) ?? 0) / total : 0 }))
        .sort((a, b) => b.value - a.value),
    }
  }, [detail.data])

  const refreshAll = () => {
    void dash.refetch()
    void dre.refetch()
    void prevDre.refetch()
    void detail.refetch()
    void flow.refetch()
    void upcoming.refetch()
  }

  const d = dash.data

  return (
    <div className="space-y-4">
      <h1 className="sr-only">Visão geral</h1>
      <BusinessUnitSwitcher />
      <AttentionStrip />
      <DailySummaryModal />

      {/* ---------- Linha superior ---------- */}
      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1">
          <div>
            <h2 className="text-[15px] font-medium">Desempenho financeiro</h2>
            <p className="mt-0.5 text-xs text-muted">{period.label}</p>
          </div>
          <div className="flex items-center gap-2">
            {margem !== null && !dre.isLoading && <HealthTicks value={margem} />}
            <IconButton label="Atualizar dados" icon={<RefreshCw size={16} />} onClick={refreshAll} />
            <IconLink to={`/empresa/fluxo-caixa?inicio=${period.inicio}&fim=${period.fim}`} label="Abrir fluxo de caixa" icon={<ArrowUpRight size={16} />} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
          {/* Resultado + mini KPIs */}
          <div className="flex flex-col gap-5 px-1 pt-1">
            <div>
              <p className="text-xs text-muted">Resultado do período</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {dre.isLoading ? (
                  <Skeleton className="h-10 w-48" />
                ) : dre.isError ? (
                  <span className="text-sm text-negative">Erro ao carregar</span>
                ) : (
                  <>
                    <span
                      className={cn(
                        'text-[32px] font-medium leading-none tracking-tight tabular-nums sm:text-[36px]',
                        resultado < 0 && 'text-negative',
                      )}
                    >
                      {formatBRL(resultado)}
                    </span>
                    <TrendBadge value={prevDre.isSuccess ? changePct(resultado, prevResultado) : null} />
                  </>
                )}
              </div>
              <p className="mt-2 text-xs text-muted">Regime de competência · vs. período anterior</p>
            </div>

            {dash.isError ? (
              <QueryError error={dash.error} onRetry={() => void dash.refetch()} />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <StatLink to="/empresa/contas-receber?status=aberto">
                  <MiniStat label="A receber no mês" tone="green" value={formatBRL(d?.a_receber_mes)} loading={dash.isLoading} />
                </StatLink>
                <StatLink to="/empresa/contas-pagar?status=aberto">
                  <MiniStat label="A pagar no mês" tone="red" value={formatBRL(d?.a_pagar_mes)} loading={dash.isLoading} />
                </StatLink>
                <StatLink to="/empresa/contas-pagar?status=vencido">
                  <MiniStat
                    label="Vencidos a pagar"
                    tone="red"
                    value={formatBRL(d?.vencidos_pagar)}
                    valueClassName={num(d?.vencidos_pagar) > 0 ? 'text-negative' : undefined}
                    hint={countHint(d?.qtd_vencidos_pagar)}
                    loading={dash.isLoading}
                  />
                </StatLink>
                <StatLink to="/empresa/contas-receber?status=vencido">
                  <MiniStat
                    label="Vencidos a receber"
                    tone="yellow"
                    value={formatBRL(d?.vencidos_receber)}
                    hint={countHint(d?.qtd_vencidos_receber)}
                    loading={dash.isLoading}
                  />
                </StatLink>
              </div>
            )}
          </div>

          {/* Card laranja: saldo de caixa */}
          <div className="relative overflow-hidden rounded-[22px] bg-brand p-5 text-white">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs text-white/85">Saldo de caixa</p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {dash.isLoading ? (
                    <span className="block h-10 w-48 animate-pulse rounded-xl bg-white/20" />
                  ) : (
                    <span className="text-[32px] font-medium leading-none tracking-tight tabular-nums sm:text-[36px]">
                      {formatBRL(d?.saldo_caixa_total)}
                    </span>
                  )}
                  {!flow.isLoading && flow.saldoInicial !== 0 && (
                    <TrendBadge value={changePct(saldoFinal, flow.saldoInicial)} className="bg-white text-ink" />
                  )}
                </div>
              </div>
              <BrandPeriodPills value={matchPreset(period)} onChange={(p) => period.setPeriod(presetPeriod(p))} />
            </div>
            <div className="mt-4 h-[210px] w-full" role="img" aria-label="Evolução do saldo de caixa acumulado">
              {flow.isLoading ? (
                <span className="block h-full w-full animate-pulse rounded-2xl bg-white/10" />
              ) : flow.isError ? (
                <div className="flex h-full items-center justify-center text-sm text-white/90">
                  Não foi possível carregar o fluxo de caixa.
                </div>
              ) : !flow.rows.some((r) => r.entradas || r.saidas || r.saldo_acumulado) ? (
                <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-white/30 text-sm text-white/90">
                  Sem movimentação de caixa no período.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={flow.rows} margin={{ top: 10, right: 6, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="dashArea" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.32} />
                        <stop offset="100%" stopColor="#FFFFFF" stopOpacity={0.04} />
                      </linearGradient>
                      <pattern id="dashHatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
                        <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,.18)" strokeWidth="1.5" />
                      </pattern>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,.18)" strokeDasharray="3 5" vertical={false} />
                    <XAxis
                      dataKey="month"
                      tickFormatter={monthTick}
                      tick={{ fill: 'rgba(255,255,255,.8)', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={8}
                    />
                    <YAxis
                      tickFormatter={compactBRL}
                      tick={{ fill: 'rgba(255,255,255,.8)', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      domain={['auto', 'auto']}
                    />
                    <Tooltip
                      cursor={{ stroke: 'rgba(255,255,255,.6)', strokeWidth: 18, strokeOpacity: 0.25 }}
                      content={
                        <ChartTooltip
                          labelFormatter={(l) => monthLongLabel(String(l))}
                          names={{ saldo_acumulado: 'Saldo acumulado' }}
                          footer={(items) => {
                            const p = items[0]?.payload as { saldo?: number } | undefined
                            const s = num(p?.saldo)
                            return (
                              <span className={cn('text-xs', s < 0 ? 'text-negative' : 'text-positive')}>
                                {s >= 0 ? '+' : '−'}
                                {formatBRL(Math.abs(s))} no mês
                              </span>
                            )
                          }}
                        />
                      }
                    />
                    <Area type="monotone" dataKey="saldo_acumulado" stroke="none" fill="url(#dashHatch)" isAnimationActive={false} />
                    <Area
                      type="monotone"
                      dataKey="saldo_acumulado"
                      stroke="#FFC72C"
                      strokeWidth={2.5}
                      fill="url(#dashArea)"
                      dot={false}
                      activeDot={{ r: 5, fill: '#FFFFFF', stroke: '#FFC72C', strokeWidth: 3 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* ---------- Próximos vencimentos ---------- */}
      <Card className="p-3 sm:p-4">
        <div className="flex items-center gap-3">
          <p className="hidden w-28 shrink-0 pl-2 text-[13px] text-fg/90 md:block">Próximos vencimentos</p>
          <div className="scrollbar-none flex min-w-0 flex-1 items-stretch gap-0 overflow-x-auto">
            {upcoming.isLoading ? (
              <div className="flex w-full gap-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 flex-1" />
                ))}
              </div>
            ) : upcoming.isError ? (
              <p className="px-3 py-3 text-sm text-negative">Não foi possível carregar os próximos vencimentos.</p>
            ) : (upcoming.data ?? []).length === 0 ? (
              <p className="flex items-center gap-2 px-3 py-3 text-sm text-muted">
                <CalendarClock size={16} /> Nenhuma conta em aberto com vencimento futuro.
              </p>
            ) : (
              upcoming.data!.map((u, i) => (
                <Link
                  key={`${u.kind}-${u.id}`}
                  title={`${u.description} — ${formatBRL(u.amount)} (${u.kind === 'pagar' ? 'a pagar' : 'a receber'})`}
                  to={u.kind === 'pagar' ? '/empresa/contas-pagar?status=aberto' : '/empresa/contas-receber?status=aberto'}
                  className={cn(
                    'relative flex min-w-[260px] flex-1 items-center gap-3 rounded-sub px-3 py-2 transition-colors hover:bg-hover',
                    i > 0 && 'border-l border-line',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
                      u.kind === 'pagar' ? 'bg-negative text-white' : 'bg-white text-ink',
                    )}
                    aria-hidden
                  >
                    {u.kind === 'pagar' ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-fg" title={u.description}>
                      {u.description}
                    </span>
                    <span className="mt-0.5 block whitespace-nowrap text-[13px] font-medium tabular-nums">
                      {formatBRL(u.amount)}{' '}
                      <span className="sr-only">{u.kind === 'pagar' ? 'a pagar' : 'a receber'}</span>
                    </span>
                  </span>
                  <DueBadge date={u.due_date} />
                </Link>
              ))
            )}
          </div>
          <IconLink to="/empresa/contas-pagar?status=aberto" label="Ver contas em aberto" icon={<ChevronRight size={16} />} />
        </div>
      </Card>

      {/* ---------- Linha inferior ---------- */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
        {/* Composição de despesas */}
        <Card className="md:col-span-2 xl:col-span-1">
          <CardHeader
            title="Composição de despesas"
            subtitle={composicao.total ? `Total ${formatBRL(composicao.total)}` : undefined}
            actions={
              <IconLink to={`/empresa/dre?inicio=${period.inicio}&fim=${period.fim}`} label="Abrir DRE" icon={<ArrowUpRight size={16} />} />
            }
          />
          {detail.isLoading ? (
            <div className="grid h-[200px] grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-full rounded-[14px]" />
              ))}
            </div>
          ) : detail.isError ? (
            <QueryError error={detail.error} onRetry={() => void detail.refetch()} />
          ) : composicao.items.length === 0 ? (
            <EmptyState title="Sem despesas no período" className="py-8" />
          ) : (
            <ul
              className="grid gap-2.5"
              style={{ gridTemplateColumns: `repeat(${Math.max(composicao.items.length, 3)}, minmax(0, 1fr))` }}
              aria-label="Composição de despesas por grupo da DRE"
            >
              {composicao.items.map((it, i) => {
                const st = BAR_STYLES[i % BAR_STYLES.length]
                const h = Math.max(it.pct * 100, 6)
                const inside = h >= 22
                return (
                  <li key={it.group} className="flex min-w-0 flex-col items-center gap-2">
                    <div className="relative h-[180px] w-full overflow-hidden rounded-[14px] bg-hatch" title={formatBRL(it.value)}>
                      {!inside && (
                        <span className="absolute left-2.5 text-xs font-medium text-fg" style={{ bottom: `calc(${h}% + 6px)` }}>
                          {formatPercent(it.pct, 0)}
                        </span>
                      )}
                      <div className={cn('absolute inset-x-0 bottom-0 rounded-[14px]', st.fill)} style={{ height: `${h}%` }}>
                        {inside && (
                          <span className={cn('absolute left-2.5 top-2 text-xs font-medium', st.text)}>
                            {formatPercent(it.pct, 0)}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="w-full truncate text-center text-[11px] text-muted" title={DRE_GROUP_LABEL[it.group]}>
                      {DRE_GROUP_LABEL[it.group]}
                    </span>
                    <span className="-mt-1.5 text-[11px] font-medium tabular-nums text-fg/90">{compactBRL(it.value)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* Gauge margem líquida */}
        <Card className="flex flex-col">
          <CardHeader
            title="Margem líquida"
            className="mb-2"
            actions={
              <IconLink to={`/empresa/dre?inicio=${period.inicio}&fim=${period.fim}`} label="Abrir DRE" icon={<ArrowUpRight size={16} />} />
            }
          />
          {dre.isLoading ? (
            <Skeleton className="mx-auto mt-6 h-32 w-56 rounded-t-full" />
          ) : dre.isError ? (
            <QueryError error={dre.error} onRetry={() => void dre.refetch()} />
          ) : margem === null ? (
            <EmptyState title="Sem receita no período" className="py-8" />
          ) : (
            <div className="flex flex-1 flex-col justify-end">
              <p className="mb-1 text-[32px] font-medium leading-none tabular-nums">
                <span className={cn(margem < 0 && 'text-negative')}>{formatPercent(margem)}</span>
              </p>
              <Gauge
                value={Math.max(0, Math.min(100, margem * 100))}
                max={100}
                label={<span className="sr-only">{formatPercent(margem)}</span>}
                color={margem < 0 ? '#FF5A4E' : '#3DDC84'}
                size={250}
                thickness={30}
                className="mx-auto"
                caption={`Resultado ${formatBRL(resultado).replace(' ', '\u00a0')} sobre receita bruta de ${formatBRL(receitaBruta).replace(' ', '\u00a0')}`}
              />
            </div>
          )}
        </Card>

        {/* Resumo DRE x Caixa */}
        <div className="flex flex-col rounded-card border border-edge bg-[#232325] p-5 sm:p-6">
          <div className="mb-5 flex items-start justify-between gap-3">
            <h3 className="inline-flex items-center gap-2 text-[15px] font-medium">
              <Sparkles size={15} className="text-yellow" /> Resumo DRE x Caixa
            </h3>
            <IconLink to={`/empresa/comparativo?inicio=${period.inicio}&fim=${period.fim}`} label="Abrir comparativo DRE x Caixa" icon={<ArrowUpRight size={16} />} />
          </div>
          {dre.isLoading || flow.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : dre.isError || flow.isError ? (
            <p className="text-sm text-negative">Não foi possível montar o resumo.</p>
          ) : (
            <SummaryText
              resultado={resultado}
              caixa={caixaPeriodo}
              vencidosReceber={num(d?.vencidos_receber)}
              vencidosPagar={num(d?.vencidos_pagar)}
            />
          )}
          <div className="mt-auto flex flex-wrap gap-2 pt-5">
            <span className="inline-flex h-10 items-center gap-2 rounded-full bg-black/40 px-4 text-xs">
              <span className="h-2 w-2 rounded-full bg-brand" /> DRE
              <b className="tabular-nums">{compactBRL(resultado)}</b>
            </span>
            <span className="inline-flex h-10 items-center gap-2 rounded-full bg-black/40 px-4 text-xs">
              <span className="h-2 w-2 rounded-full bg-yellow" /> Caixa
              <b className="tabular-nums">{compactBRL(caixaPeriodo)}</b>
            </span>
          </div>
        </div>
      </div>

      {/* ---------- Ranking de fornecedores ---------- */}
      <TopSuppliersCard />
    </div>
  )
}

function countHint(n: number | undefined) {
  if (n === undefined || n === null) return undefined
  const q = num(n)
  return q === 0 ? 'Nenhuma conta' : `${q} ${q === 1 ? 'conta' : 'contas'}`
}

function StatLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="block rounded-sub transition hover:ring-1 hover:ring-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60">
      {children}
    </Link>
  )
}

/** Barra de "ticks" estilo Health Score do FinPoint, mostrando a margem líquida. */
function HealthTicks({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(1, value))
  const total = 14
  const on = Math.round(pct * total)
  return (
    <div className="mr-1 hidden items-center gap-2 rounded-full border border-edge px-3 py-2 sm:flex" title="Margem líquida do período">
      <span className="flex items-end gap-[2px]" aria-hidden>
        {Array.from({ length: total }).map((_, i) => (
          <span key={i} className={cn('h-3 w-[2px] rounded-full', i < on ? 'bg-yellow' : 'bg-white/15')} />
        ))}
      </span>
      <span className="text-xs font-medium tabular-nums">{formatPercent(value, 0)}</span>
      <span className="text-xs text-muted">Margem</span>
    </div>
  )
}

const PILL_PRESETS: { p: PeriodPreset; label: string; title: string }[] = [
  { p: '1M', label: '1M', title: 'Este mês' },
  { p: '3M', label: '3M', title: 'Últimos 3 meses' },
  { p: '6M', label: '6M', title: 'Últimos 6 meses' },
  { p: '1A', label: '1A', title: 'Últimos 12 meses' },
  { p: 'ALL', label: 'Tudo', title: 'Todo o período' },
]

function BrandPeriodPills({ value, onChange }: { value: PeriodPreset | null; onChange: (p: PeriodPreset) => void }) {
  return (
    <div role="radiogroup" aria-label="Período" className="flex items-center gap-1">
      {PILL_PRESETS.map((o) => {
        const active = value === o.p
        return (
          <button
            key={o.p}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            onClick={() => onChange(o.p)}
            className={cn(
              'relative h-7 px-2 text-xs font-medium transition-colors',
              active ? 'text-white' : 'text-white/75 hover:text-white',
            )}
          >
            {o.label}
            {active && <span className="absolute inset-x-2 -bottom-0.5 h-[2px] rounded-full bg-white" />}
          </button>
        )
      })}
    </div>
  )
}

function DueBadge({ date }: { date: string }) {
  const d = parseISODate(date)
  const days = d ? differenceInCalendarDays(d, new Date()) : 0
  const label = days <= 0 ? 'Hoje' : days === 1 ? 'Amanhã' : days <= 30 ? `em ${days} dias` : formatDate(date)
  return (
    <span
      title={`Vencimento em ${formatDate(date)}`}
      className={cn(
        'shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium',
        days <= 3 ? 'bg-yellow-soft text-yellow' : 'bg-white/10 text-fg',
      )}
    >
      {label}
    </span>
  )
}

function SummaryText({
  resultado,
  caixa,
  vencidosReceber,
  vencidosPagar,
}: {
  resultado: number
  caixa: number
  vencidosReceber: number
  vencidosPagar: number
}) {
  const diff = resultado - caixa
  const conv = resultado > 0 ? caixa / resultado : null
  return (
    <div className="space-y-3 text-[13px] leading-relaxed text-fg/85">
      <p>
        No período, a empresa teve <b className="text-white">resultado de <span className="whitespace-nowrap">{formatBRL(resultado)}</span></b> (competência) e{' '}
        <b className="text-white">geração de caixa de <span className="whitespace-nowrap">{formatBRL(caixa)}</span></b>.
      </p>
      <p>
        {Math.abs(diff) < 0.01 ? (
          <>Resultado e caixa estão alinhados.</>
        ) : diff > 0 ? (
          <>
            <b className="whitespace-nowrap text-white">{formatBRL(diff)}</b> do resultado ainda não virou dinheiro
            {conv !== null && (
              <>
                {' '}
                — conversão de <b className="text-white">{formatPercent(conv, 0)}</b>
              </>
            )}
            .
          </>
        ) : (
          <>
            O caixa superou o resultado em <b className="whitespace-nowrap text-white">{formatBRL(-diff)}</b> (recebimentos de meses
            anteriores ou despesas ainda não pagas).
          </>
        )}
      </p>
      {(vencidosReceber > 0 || vencidosPagar > 0) && (
        <p className="text-muted">
          Em atraso: <span className="text-yellow">{formatBRL(vencidosReceber)}</span> a receber e{' '}
          <span className="text-negative">{formatBRL(vencidosPagar)}</span> a pagar.
        </p>
      )}
    </div>
  )
}

interface UpcomingItem {
  id: string
  kind: 'pagar' | 'receber'
  description: string
  amount: number
  due_date: string
}

/** 5 contas em aberto (pagar + receber) com vencimento mais próximo a partir de hoje. */
function useUpcoming() {
  const { activeCompanyId } = useAuth()
  const { selectedId } = useBusinessUnit()
  const today = todayISO()
  return useQuery({
    queryKey: ['empresa', 'proximos-vencimentos', activeCompanyId, selectedId, today],
    enabled: !!activeCompanyId,
    queryFn: async () => {
      const q = (view: string, settled: string) => {
        let b = supabase
          .from(view)
          .select('id, description, amount, due_date')
          .eq('company_id', activeCompanyId!)
          .is(settled, null)
          .gte('due_date', today)
        b = applyUnitFilter(b, selectedId)
        return b.order('due_date').order('description').order('id').limit(5)
      }
      const [p, r] = await Promise.all([q('accounts_payable_view', 'paid_date'), q('accounts_receivable_view', 'received_date')])
      type Raw = { id: string; description: string; amount: number; due_date: string }
      const pays = unwrap<Raw[]>(p).map<UpcomingItem>((x) => ({ ...x, amount: num(x.amount), kind: 'pagar' }))
      const recs = unwrap<Raw[]>(r).map<UpcomingItem>((x) => ({ ...x, amount: num(x.amount), kind: 'receber' }))
      // ordem estável (mesma data: a pagar antes de a receber, depois descrição) — igual para admin e usuário
      return [...pays, ...recs]
        .sort(
          (a, b) =>
            a.due_date.localeCompare(b.due_date) ||
            a.kind.localeCompare(b.kind) ||
            a.description.localeCompare(b.description, 'pt-BR') ||
            a.id.localeCompare(b.id),
        )
        .slice(0, 5)
    },
  })
}
