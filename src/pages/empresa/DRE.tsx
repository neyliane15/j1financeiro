import { Fragment, useMemo, useState } from 'react'
import { ChevronRight, Percent, TrendingUp } from 'lucide-react'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  Card,
  CardHeader,
  CHART_COLORS,
  ChartTooltip,
  EmptyState,
  HatchPattern,
  KpiCard,
  PageHeader,
  PeriodFilter,
  axisProps,
  cn,
  gridProps,
} from '@/components/ui'
import {
  ChartLegend,
  ChartSkeleton,
  QueryError,
  TableSkeleton,
  changePct,
  compactBRL,
  monthTick,
  num,
  previousPeriod,
  ratio,
} from '@/components/empresa/shared'
import { formatBRL, formatPercent, monthLabel, monthLongLabel } from '@/lib/format'
import { periodBounds, usePeriod } from '@/hooks/usePeriod'
import { useRpc } from '@/hooks/useSupabaseQuery'
import type { DreGroup, DreRow, DreSummaryRow } from '@/lib/types'
import { BusinessUnitSwitcher } from '@/components/empresa/BusinessUnitSwitcher'

type SummaryKey = Exclude<keyof DreSummaryRow, 'month'>

interface DreLine {
  key: string
  label: string
  kind: 'group' | 'result'
  /** valor exibido (com sinal) a partir do resumo mensal */
  value: (s: DreSummaryRow) => number
  /** grupos (com sinal) cujas categorias aparecem ao expandir */
  groups?: { group: DreGroup; sign: 1 | -1 }[]
  strong?: boolean
}

const v = (s: DreSummaryRow, k: SummaryKey) => num(s[k])

const LINES: DreLine[] = [
  { key: 'rb', label: 'Receita bruta', kind: 'group', value: (s) => v(s, 'receita_bruta'), groups: [{ group: 'receita_bruta', sign: 1 }] },
  { key: 'ded', label: '(−) Deduções', kind: 'group', value: (s) => -v(s, 'deducoes'), groups: [{ group: 'deducoes', sign: -1 }] },
  { key: 'rl', label: '= Receita líquida', kind: 'result', value: (s) => v(s, 'receita_liquida') },
  { key: 'cus', label: '(−) Custos', kind: 'group', value: (s) => -v(s, 'custos'), groups: [{ group: 'custos', sign: -1 }] },
  { key: 'lb', label: '= Lucro bruto', kind: 'result', value: (s) => v(s, 'lucro_bruto') },
  {
    key: 'dop',
    label: '(−) Despesas operacionais',
    kind: 'group',
    value: (s) => -v(s, 'despesas_operacionais'),
    groups: [{ group: 'despesas_operacionais', sign: -1 }],
  },
  { key: 'ro', label: '= Resultado operacional', kind: 'result', value: (s) => v(s, 'resultado_operacional') },
  {
    key: 'rf',
    label: '(+/−) Resultado financeiro',
    kind: 'group',
    value: (s) => v(s, 'resultado_financeiro'),
    groups: [
      { group: 'receitas_financeiras', sign: 1 },
      { group: 'despesas_financeiras', sign: -1 },
    ],
  },
  { key: 'imp', label: '(−) Impostos', kind: 'group', value: (s) => -v(s, 'impostos'), groups: [{ group: 'impostos', sign: -1 }] },
  { key: 'rliq', label: '= Resultado líquido', kind: 'result', value: (s) => v(s, 'resultado_liquido'), strong: true },
]

interface Amounts {
  byMonth: Map<string, number>
  total: number
}

interface CatLine extends Amounts {
  name: string
  sign: 1 | -1
  /** subcategorias do plano de contas (vazio quando a categoria não tem) */
  subs: ({ name: string } & Amounts)[]
}

interface CatAgg extends Amounts {
  order: string
  subs: Map<string, Amounts>
}

const monthKey = (m: string) => String(m).slice(0, 10)

export default function DRE() {
  const period = usePeriod()
  const args = { p_start: period.start, p_end: period.end }
  const summary = useRpc('rpc_dre_summary', args)
  const detail = useRpc('rpc_dre', args)
  const prev = previousPeriod(period)
  const prevBounds = periodBounds(prev)
  const prevSummary = useRpc('rpc_dre_summary', { p_start: prevBounds.start, p_end: prevBounds.end })

  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const toggle = (k: string) =>
    setExpanded((s) => {
      const n = new Set(s)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })

  const months = useMemo(() => (summary.data ?? []).map((s) => monthKey(s.month)), [summary.data])

  const totalsRow = useMemo(() => sumSummary(summary.data ?? []), [summary.data])
  const prevTotals = useMemo(() => sumSummary(prevSummary.data ?? []), [prevSummary.data])

  // categorias (e subcategorias) por grupo da DRE
  const categoriesByGroup = useMemo(() => {
    const add = (a: Amounts, m: string, val: number) => {
      a.byMonth.set(m, (a.byMonth.get(m) ?? 0) + val)
      a.total += val
    }
    const map = new Map<DreGroup, Map<string, CatAgg>>()
    for (const r of (detail.data ?? []) as DreRow[]) {
      const g = map.get(r.dre_group) ?? new Map<string, CatAgg>()
      const c = g.get(r.category_name) ?? {
        byMonth: new Map<string, number>(),
        total: 0,
        order: r.category_order ?? '',
        subs: new Map<string, Amounts>(),
      }
      const m = monthKey(r.month)
      const val = num(r.total)
      add(c, m, val)
      if (r.subcategory_name) {
        const sub = c.subs.get(r.subcategory_name) ?? { byMonth: new Map<string, number>(), total: 0 }
        add(sub, m, val)
        c.subs.set(r.subcategory_name, sub)
      }
      g.set(r.category_name, c)
      map.set(r.dre_group, g)
    }
    return map
  }, [detail.data])

  const catLinesFor = (line: DreLine): CatLine[] => {
    const out: CatLine[] = []
    for (const { group, sign } of line.groups ?? []) {
      const g = categoriesByGroup.get(group)
      if (!g) continue
      // plano de contas na ordem do código (1 Operacionais, 2 ...); categorias soltas pelo valor
      const entries = [...g.entries()].sort(
        (a, b) => a[1].order.localeCompare(b[1].order) || b[1].total - a[1].total,
      )
      for (const [name, c] of entries) {
        const subs = [...c.subs.entries()].map(([n, a]) => ({ name: n, ...a }))
        // valor lançado direto na categoria (sem subcategoria) aparece como "Outros"
        const direct = c.total - subs.reduce((t, x) => t + x.total, 0)
        if (subs.length && Math.abs(direct) >= 0.005) {
          const byMonth = new Map(c.byMonth)
          for (const x of subs) for (const [m, val] of x.byMonth) byMonth.set(m, (byMonth.get(m) ?? 0) - val)
          subs.push({ name: 'Sem subcategoria', byMonth, total: direct })
        }
        out.push({ name, sign, byMonth: c.byMonth, total: c.total, subs })
      }
    }
    return out
  }

  const rb = num(totalsRow.receita_bruta)
  const margin = ratio(num(totalsRow.resultado_liquido), rb)
  const prevMargin = ratio(num(prevTotals.resultado_liquido), num(prevTotals.receita_bruta))
  const loading = summary.isLoading
  const hasData = (summary.data ?? []).some((s) =>
    (['receita_bruta', 'deducoes', 'custos', 'despesas_operacionais', 'resultado_financeiro', 'impostos'] as SummaryKey[]).some(
      (k) => num(s[k]) !== 0,
    ),
  )

  const chartData = (summary.data ?? []).map((s) => ({
    month: monthKey(s.month),
    receita_liquida: num(s.receita_liquida),
    lucro_bruto: num(s.lucro_bruto),
    resultado_liquido: num(s.resultado_liquido),
  }))

  const cmp = (a: number, b: number) => (prevSummary.isSuccess ? changePct(a, b) : null)

  return (
    <div className="space-y-5">
      <BusinessUnitSwitcher />
      <PageHeader
        title="DRE"
        subtitle="Demonstração do Resultado do Exercício — regime de competência"
        actions={<PeriodFilter value={period} onChange={period.setPeriod} />}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Receita líquida"
          value={summary.isError ? '—' : num(totalsRow.receita_liquida)}
          loading={loading}
          change={cmp(num(totalsRow.receita_liquida), num(prevTotals.receita_liquida))}
          hint={`Receita bruta: ${formatBRL(rb)}`}
        />
        <KpiCard
          title="Lucro bruto"
          value={summary.isError ? '—' : num(totalsRow.lucro_bruto)}
          loading={loading}
          tone={num(totalsRow.lucro_bruto) < 0 ? 'negative' : 'default'}
          change={cmp(num(totalsRow.lucro_bruto), num(prevTotals.lucro_bruto))}
          hint="Receita líquida − custos"
        />
        <KpiCard
          variant="accent"
          title="Resultado líquido"
          value={summary.isError ? '—' : num(totalsRow.resultado_liquido)}
          loading={loading}
          icon={<TrendingUp size={18} />}
          change={cmp(num(totalsRow.resultado_liquido), num(prevTotals.resultado_liquido))}
          hint="Comparado ao período anterior"
        />
        <KpiCard
          title="Margem líquida"
          value={summary.isError ? '—' : margin === null ? '—' : formatPercent(margin)}
          loading={loading}
          icon={<Percent size={18} />}
          tone={margin !== null && margin < 0 ? 'negative' : 'positive'}
          change={
            margin !== null && prevMargin !== null && Math.abs(num(prevTotals.receita_bruta)) >= 100
              ? (margin - prevMargin) * 100
              : null
          }
          changeSuffix=" p.p."
          hint="Resultado líquido ÷ receita bruta (variação em p.p.)"
        />
      </div>

      <Card>
        <CardHeader
          title="Demonstrativo"
          subtitle={`${period.label} · clique nos grupos para ver as categorias e subcategorias`}
          actions={
            hasData && (
              <button
                type="button"
                className="text-xs font-medium text-muted underline-offset-4 hover:text-fg hover:underline"
                onClick={() =>
                  setExpanded((s) =>
                    s.size
                      ? new Set()
                      : new Set(
                          LINES.filter((l) => l.groups).flatMap((l) => [
                            l.key,
                            ...catLinesFor(l).map((c) => `${l.key}:${c.sign}:${c.name}`),
                          ]),
                        ),
                  )
                }
              >
                {expanded.size ? 'Recolher tudo' : 'Expandir tudo'}
              </button>
            )
          }
        />
        {loading ? (
          <TableSkeleton rows={10} />
        ) : summary.isError ? (
          <QueryError error={summary.error} onRetry={() => void summary.refetch()} />
        ) : !hasData ? (
          <EmptyState title="Sem lançamentos no período" description="Cadastre contas a pagar/receber para gerar a DRE." />
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full border-collapse text-sm" aria-label="DRE por mês">
              <thead className="border-b border-line">
                <tr>
                  <th className="sticky left-0 z-10 bg-card px-3 py-3 text-left text-xs font-medium text-muted">Conta</th>
                  {months.map((m) => (
                    <th key={m} className="whitespace-nowrap px-3 py-3 text-right text-xs font-medium capitalize text-muted">
                      {monthLabel(m)}
                    </th>
                  ))}
                  <th className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold text-fg">Total</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right text-xs font-medium text-muted" title="Análise vertical: % sobre a receita bruta">
                    AV%
                  </th>
                </tr>
              </thead>
              <tbody>
                {LINES.map((line) => {
                  const values = (summary.data ?? []).map((s) => line.value(s))
                  const total = line.value(totalsRow)
                  const cats = line.groups ? catLinesFor(line) : []
                  const canExpand = cats.length > 0
                  const isOpen = expanded.has(line.key)
                  const result = line.kind === 'result'
                  return (
                    <Fragment key={line.key}>
                      <tr
                        className={cn(
                          'border-b border-line',
                          result && 'bg-[#1E1E20]',
                          line.strong && 'bg-[#2A1A15]',
                        )}
                      >
                        <td
                          className={cn(
                            'sticky left-0 z-10 whitespace-nowrap px-3 py-3',
                            line.strong ? 'bg-[#2A1A15]' : result ? 'bg-[#1E1E20]' : 'bg-card',
                          )}
                        >
                          {canExpand ? (
                            <button
                              type="button"
                              onClick={() => toggle(line.key)}
                              aria-expanded={isOpen}
                              className="inline-flex items-center gap-1.5 text-left text-fg hover:text-white"
                            >
                              <ChevronRight
                                size={15}
                                className={cn('text-muted transition-transform', isOpen && 'rotate-90')}
                              />
                              {line.label}
                            </button>
                          ) : (
                            <span className={cn(result ? 'pl-0 font-semibold' : 'pl-[22px]', line.strong && 'text-white')}>
                              {line.label}
                            </span>
                          )}
                        </td>
                        {values.map((val, i) => (
                          <ValueCell key={months[i]} value={val} bold={result} />
                        ))}
                        <ValueCell value={total} bold />
                        <td className="whitespace-nowrap px-3 py-3 text-right text-xs tabular-nums text-muted">
                          {rb ? formatPercent(total / rb) : '—'}
                        </td>
                      </tr>
                      {isOpen &&
                        cats.map((c) => {
                          const catKey = `${line.key}:${c.sign}:${c.name}`
                          const catOpen = expanded.has(catKey)
                          return (
                            <Fragment key={catKey}>
                              <tr className="border-b border-line/60 text-[13px]">
                                <td className="sticky left-0 z-10 whitespace-nowrap bg-card py-2 pl-10 pr-3 text-muted">
                                  {c.subs.length ? (
                                    <button
                                      type="button"
                                      onClick={() => toggle(catKey)}
                                      aria-expanded={catOpen}
                                      className="-ml-5 inline-flex items-center gap-1 text-left text-fg/90 hover:text-white"
                                    >
                                      <ChevronRight
                                        size={13}
                                        className={cn('text-muted transition-transform', catOpen && 'rotate-90')}
                                      />
                                      {c.name}
                                    </button>
                                  ) : (
                                    c.name
                                  )}
                                </td>
                                {months.map((m) => (
                                  <ValueCell key={m} value={c.sign * (c.byMonth.get(m) ?? 0)} muted small />
                                ))}
                                <ValueCell value={c.sign * c.total} muted small />
                                <td className="whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums text-muted">
                                  {rb ? formatPercent((c.sign * c.total) / rb) : '—'}
                                </td>
                              </tr>
                              {catOpen &&
                                c.subs.map((sub) => (
                                  <tr key={`${catKey}:${sub.name}`} className="border-b border-line/40 text-[12px]">
                                    <td className="sticky left-0 z-10 whitespace-nowrap bg-card py-1.5 pl-16 pr-3 text-muted">
                                      {sub.name}
                                    </td>
                                    {months.map((m) => (
                                      <ValueCell key={m} value={c.sign * (sub.byMonth.get(m) ?? 0)} muted small />
                                    ))}
                                    <ValueCell value={c.sign * sub.total} muted small />
                                    <td className="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-muted">
                                      {rb ? formatPercent((c.sign * sub.total) / rb) : '—'}
                                    </td>
                                  </tr>
                                ))}
                            </Fragment>
                          )
                        })}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {detail.isError && (
              <p className="mt-3 text-xs text-negative">Não foi possível carregar o detalhamento por categoria.</p>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Evolução mensal"
          subtitle="Receita líquida, lucro bruto e resultado líquido"
          actions={
            <ChartLegend
              items={[
                { label: 'Receita líquida', color: CHART_COLORS.white },
                { label: 'Resultado líquido', color: CHART_COLORS.brand },
                { label: 'Lucro bruto', color: CHART_COLORS.yellow, line: true },
              ]}
            />
          }
        />
        {loading ? (
          <ChartSkeleton />
        ) : summary.isError ? (
          <QueryError error={summary.error} onRetry={() => void summary.refetch()} />
        ) : !hasData ? (
          <EmptyState title="Sem dados para o gráfico" />
        ) : (
          <div className="h-[280px] w-full" role="img" aria-label="Gráfico da evolução mensal da DRE">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={6}>
                <HatchPattern />
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="month" {...axisProps} tickFormatter={monthTick} />
                <YAxis {...axisProps} width={64} tickFormatter={compactBRL} />
                <ReferenceLine y={0} stroke="#3a3a3d" />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,.04)' }}
                  content={
                    <ChartTooltip
                      labelFormatter={(l) => monthLongLabel(String(l))}
                      names={{
                        receita_liquida: 'Receita líquida',
                        resultado_liquido: 'Resultado líquido',
                        lucro_bruto: 'Lucro bruto',
                      }}
                    />
                  }
                />
                <Bar
                  dataKey="receita_liquida"
                  fill={CHART_COLORS.white}
                  radius={[8, 8, 0, 0]}
                  maxBarSize={30}
                  background={{ fill: 'url(#hatch)', radius: 8 }}
                />
                <Bar dataKey="resultado_liquido" fill={CHART_COLORS.brand} radius={[8, 8, 0, 0]} maxBarSize={30} />
                <Line
                  type="monotone"
                  dataKey="lucro_bruto"
                  stroke={CHART_COLORS.yellow}
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: CHART_COLORS.yellow, strokeWidth: 0 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>
    </div>
  )
}

function ValueCell({ value, bold, muted, small }: { value: number; bold?: boolean; muted?: boolean; small?: boolean }) {
  const zero = Math.abs(value) < 0.005
  return (
    <td
      className={cn(
        'whitespace-nowrap px-2.5 text-right text-[13px] tabular-nums',
        small ? 'py-2' : 'py-3',
        bold && 'font-semibold',
        zero ? 'text-muted/60' : value < 0 ? 'text-negative' : muted ? 'text-fg/80' : 'text-fg',
      )}
    >
      {zero ? '—' : formatBRL(value)}
    </td>
  )
}

function sumSummary(rows: DreSummaryRow[]): DreSummaryRow {
  const keys: SummaryKey[] = [
    'receita_bruta',
    'deducoes',
    'receita_liquida',
    'custos',
    'lucro_bruto',
    'despesas_operacionais',
    'resultado_operacional',
    'resultado_financeiro',
    'impostos',
    'resultado_liquido',
  ]
  const out = { month: '' } as DreSummaryRow
  for (const k of keys) out[k] = Math.round(rows.reduce((t, r) => t + num(r[k]), 0) * 100) / 100
  return out
}
