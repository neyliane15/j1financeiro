import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, Info, Scale } from 'lucide-react'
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
  Table,
  TBody,
  TD,
  TFoot,
  TH,
  THead,
  TR,
  axisProps,
  cn,
  gridProps,
} from '@/components/ui'
import {
  ChartLegend,
  ChartSkeleton,
  QueryError,
  Skeleton,
  TableSkeleton,
  compactBRL,
  monthTick,
  num,
  ratio,
  capFirst,
  sumBy,
} from '@/components/empresa/shared'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatPercent, monthLongLabel } from '@/lib/format'
import { usePeriod } from '@/hooks/usePeriod'
import { unwrap, useRpc } from '@/hooks/useSupabaseQuery'
import { useAuth } from '@/contexts/AuthContext'
import { BusinessUnitSwitcher } from '@/components/empresa/BusinessUnitSwitcher'

/** Movimento mínimo de uma conta (pagar ou receber) para conciliar competência x caixa. */
interface Mov {
  amount: number
  competence: string
  settled: string | null
  settledAmount: number | null
}

interface Breakdown {
  recNaoRecebidas: number
  recOutrasComp: number
  despNaoPagas: number
  pagOutrasComp: number
  ajustesBaixa: number
}

const inRange = (d: string | null, s: string, e: string) => !!d && d >= s && d <= e

/**
 * Decompõe a diferença (resultado DRE − saldo de caixa) no intervalo [s, e].
 * A soma dos componentes é igual à diferença (lançamentos avulsos afetam os dois lados igualmente).
 */
function decompose(recs: Mov[], pays: Mov[], s: string, e: string): Breakdown {
  const b: Breakdown = { recNaoRecebidas: 0, recOutrasComp: 0, despNaoPagas: 0, pagOutrasComp: 0, ajustesBaixa: 0 }
  for (const r of recs) {
    const c = inRange(r.competence, s, e)
    const k = inRange(r.settled, s, e)
    const paid = r.settledAmount ?? r.amount
    if (c && k) b.ajustesBaixa += r.amount - paid
    else if (c) b.recNaoRecebidas += r.amount
    else if (k) b.recOutrasComp -= paid
  }
  for (const p of pays) {
    const c = inRange(p.competence, s, e)
    const k = inRange(p.settled, s, e)
    const paid = p.settledAmount ?? p.amount
    if (c && k) b.ajustesBaixa -= p.amount - paid
    else if (c) b.despNaoPagas -= p.amount
    else if (k) b.pagOutrasComp += paid
  }
  return b
}

const CAUSES: { key: keyof Breakdown; title: string; text: string }[] = [
  {
    key: 'recNaoRecebidas',
    title: 'Receitas ainda não recebidas',
    text: 'Vendas/serviços com competência no período que ainda estão em contas a receber (entram na DRE, mas não no caixa).',
  },
  {
    key: 'despNaoPagas',
    title: 'Despesas ainda não pagas',
    text: 'Despesas com competência no período que continuam em contas a pagar (reduzem o resultado, mas não o caixa).',
  },
  {
    key: 'recOutrasComp',
    title: 'Recebimentos de outras competências',
    text: 'Valores recebidos no período referentes a vendas de meses anteriores (ou adiantamentos).',
  },
  {
    key: 'pagOutrasComp',
    title: 'Pagamentos de outras competências',
    text: 'Contas pagas no período referentes a despesas reconhecidas em outros meses.',
  },
  {
    key: 'ajustesBaixa',
    title: 'Descontos, juros e acréscimos',
    text: 'Diferença entre o valor original e o valor efetivamente pago/recebido na baixa.',
  },
]

const SHORT: Record<keyof Breakdown, string> = {
  recNaoRecebidas: 'receitas a receber em aberto',
  despNaoPagas: 'despesas a pagar em aberto',
  recOutrasComp: 'recebimentos de meses anteriores',
  pagOutrasComp: 'pagamentos de meses anteriores',
  ajustesBaixa: 'descontos/juros nas baixas',
}

function useMovements(kind: 'pagar' | 'receber', start: string, end: string) {
  const { activeCompanyId } = useAuth()
  const view = kind === 'pagar' ? 'accounts_payable_view' : 'accounts_receivable_view'
  const dateField = kind === 'pagar' ? 'paid_date' : 'received_date'
  const amountField = kind === 'pagar' ? 'paid_amount' : 'received_amount'
  return useQuery({
    queryKey: [view, 'conciliacao', activeCompanyId, start, end],
    enabled: !!activeCompanyId,
    queryFn: async () => {
      const rows = unwrap<Record<string, unknown>[]>(
        await supabase
          .from(view)
          .select(`amount, competence_date, ${dateField}, ${amountField}`)
          .eq('company_id', activeCompanyId!)
          .or(
            `and(competence_date.gte.${start},competence_date.lte.${end}),and(${dateField}.gte.${start},${dateField}.lte.${end})`,
          ),
      )
      return rows.map<Mov>((r) => ({
        amount: num(r.amount),
        competence: String(r.competence_date),
        settled: (r[dateField] as string | null) ?? null,
        settledAmount: r[amountField] === null || r[amountField] === undefined ? null : num(r[amountField]),
      }))
    },
  })
}

export default function Comparativo() {
  const period = usePeriod()
  const data = useRpc('rpc_dre_vs_cash', { p_start: period.start, p_end: period.end })
  const recs = useMovements('receber', period.start, period.end)
  const pays = useMovements('pagar', period.start, period.end)

  const rows = useMemo(
    () =>
      (data.data ?? []).map((r) => ({
        month: String(r.month).slice(0, 10),
        resultado_dre: num(r.resultado_dre),
        saldo_caixa: num(r.saldo_caixa),
        diferenca: num(r.diferenca),
      })),
    [data.data],
  )

  const tot = useMemo(() => {
    const dre = sumBy(rows, (r) => r.resultado_dre)
    const caixa = sumBy(rows, (r) => r.saldo_caixa)
    return { dre, caixa, diff: Math.round((dre - caixa) * 100) / 100, conv: dre > 0 ? ratio(caixa, dre) : null }
  }, [rows])

  const movReady = recs.isSuccess && pays.isSuccess
  const breakdown = useMemo(
    () => (movReady ? decompose(recs.data, pays.data, period.start, period.end) : null),
    [movReady, recs.data, pays.data, period.start, period.end],
  )

  /** principal causa por mês */
  const monthCause = useMemo(() => {
    const out = new Map<string, keyof Breakdown | null>()
    if (!movReady) return out
    for (const r of rows) {
      const [y, m] = r.month.split('-').map(Number)
      const last = new Date(y, m, 0).getDate()
      const e = `${r.month.slice(0, 7)}-${String(last).padStart(2, '0')}`
      const b = decompose(recs.data, pays.data, r.month, e)
      const sign = Math.sign(r.diferenca)
      // a maior contribuição no mesmo sentido da diferença
      let best: keyof Breakdown | null = null
      for (const k of Object.keys(b) as (keyof Breakdown)[]) {
        if (Math.sign(b[k]) !== sign || Math.abs(b[k]) < 0.01) continue
        if (!best || Math.abs(b[k]) > Math.abs(b[best])) best = k
      }
      out.set(r.month, best)
    }
    return out
  }, [movReady, rows, recs.data, pays.data])

  const hasData = rows.some((r) => r.resultado_dre !== 0 || r.saldo_caixa !== 0)
  const loading = data.isLoading

  return (
    <div className="space-y-5">
      <BusinessUnitSwitcher />
      <PageHeader
        title="DRE x Fluxo de Caixa"
        subtitle="Compare o resultado econômico (competência) com a geração de caixa (pagamentos e recebimentos)"
        actions={<PeriodFilter value={period} onChange={period.setPeriod} />}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Resultado DRE"
          value={data.isError ? '—' : tot.dre}
          loading={loading}
          tone={tot.dre < 0 ? 'negative' : 'default'}
          hint="Regime de competência"
        />
        <KpiCard
          title="Saldo de caixa"
          value={data.isError ? '—' : tot.caixa}
          loading={loading}
          tone={tot.caixa < 0 ? 'negative' : 'default'}
          hint="Regime de caixa (entradas − saídas)"
        />
        <KpiCard
          variant="accent"
          title="Diferença (DRE − Caixa)"
          value={data.isError ? '—' : tot.diff}
          loading={loading}
          icon={<Scale size={18} />}
          hint={
            tot.diff > 0
              ? 'Resultado ainda não convertido em caixa'
              : tot.diff < 0
                ? 'Caixa gerado acima do resultado'
                : 'Resultado e caixa alinhados'
          }
        />
        <KpiCard
          title="Conversão em caixa"
          value={data.isError ? '—' : tot.conv === null ? '—' : formatPercent(tot.conv)}
          loading={loading}
          tone={tot.conv === null ? 'default' : tot.conv >= 1 ? 'positive' : tot.conv < 0.5 ? 'negative' : 'default'}
          hint={tot.conv === null ? 'Sem resultado positivo no período' : 'Saldo de caixa ÷ resultado DRE'}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="Resultado x Caixa por mês"
            subtitle={period.label}
            actions={
              <ChartLegend
                items={[
                  { label: 'Resultado DRE', color: CHART_COLORS.brand },
                  { label: 'Saldo de caixa', color: CHART_COLORS.yellow },
                  { label: 'Diferença', color: CHART_COLORS.white, line: true },
                ]}
              />
            }
          />
          {loading ? (
            <ChartSkeleton height={300} />
          ) : data.isError ? (
            <QueryError error={data.error} onRetry={() => void data.refetch()} />
          ) : !hasData ? (
            <EmptyState title="Sem movimentação no período" />
          ) : (
            <div className="h-[300px] w-full" role="img" aria-label="Gráfico de resultado DRE versus saldo de caixa por mês">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={6}>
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
                        names={{ resultado_dre: 'Resultado DRE', saldo_caixa: 'Saldo de caixa', diferenca: 'Diferença' }}
                      />
                    }
                  />
                  <Bar dataKey="resultado_dre" fill={CHART_COLORS.brand} radius={[8, 8, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="saldo_caixa" fill={CHART_COLORS.yellow} radius={[8, 8, 0, 0]} maxBarSize={28} />
                  <Line
                    type="linear"
                    dataKey="diferenca"
                    stroke={CHART_COLORS.white}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={{ r: 3, fill: CHART_COLORS.white, strokeWidth: 0 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="flex flex-col">
          <CardHeader
            title={
              <span className="inline-flex items-center gap-2">
                <Info size={16} className="text-yellow" /> Por que são diferentes?
              </span>
            }
            subtitle="Principais causas da diferença no período"
          />
          {recs.isLoading || pays.isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : recs.isError || pays.isError ? (
            <QueryError
              error={recs.error ?? pays.error}
              onRetry={() => {
                void recs.refetch()
                void pays.refetch()
              }}
            />
          ) : breakdown ? (
            <CausesList breakdown={breakdown} total={tot.diff} />
          ) : null}
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Comparativo mensal"
          subtitle="A DRE reconhece receitas e despesas quando ocorrem (competência); o caixa, quando são pagas ou recebidas."
        />
        {loading ? (
          <TableSkeleton />
        ) : data.isError ? (
          <QueryError error={data.error} onRetry={() => void data.refetch()} />
        ) : (
          <Table aria-label="Comparativo mensal DRE x Caixa">
            <THead>
              <tr>
                <TH>Mês</TH>
                <TH align="right">Resultado DRE</TH>
                <TH align="right">Saldo de caixa</TH>
                <TH align="right">Diferença</TH>
                <TH align="right">Conversão</TH>
                <TH>Explicação</TH>
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => {
                const conv = r.resultado_dre > 0 ? r.saldo_caixa / r.resultado_dre : null
                const cause = monthCause.get(r.month)
                return (
                  <TR key={r.month}>
                    <TD className="whitespace-nowrap">{capFirst(monthLongLabel(r.month))}</TD>
                    <TD numeric tone={r.resultado_dre < 0 ? 'negative' : undefined}>
                      {formatBRL(r.resultado_dre)}
                    </TD>
                    <TD numeric tone={r.saldo_caixa < 0 ? 'negative' : undefined}>
                      {formatBRL(r.saldo_caixa)}
                    </TD>
                    <TD numeric className={cn('font-medium', r.diferenca < 0 && 'text-negative')}>
                      {formatBRL(r.diferenca)}
                    </TD>
                    <TD numeric>
                      <ConversionPill value={conv} />
                    </TD>
                    <TD className="min-w-[260px] text-xs text-muted">{explain(r.diferenca, cause ?? null)}</TD>
                  </TR>
                )
              })}
            </TBody>
            <TFoot>
              <tr>
                <TD>Total</TD>
                <TD numeric tone={tot.dre < 0 ? 'negative' : undefined}>
                  {formatBRL(tot.dre)}
                </TD>
                <TD numeric tone={tot.caixa < 0 ? 'negative' : undefined}>
                  {formatBRL(tot.caixa)}
                </TD>
                <TD numeric className={cn(tot.diff < 0 && 'text-negative')}>
                  {formatBRL(tot.diff)}
                </TD>
                <TD numeric>
                  <ConversionPill value={tot.conv} />
                </TD>
                <TD />
              </tr>
            </TFoot>
          </Table>
        )}
      </Card>
    </div>
  )
}

function explain(diff: number, cause: keyof Breakdown | null): string {
  if (Math.abs(diff) < 0.01) return 'Resultado e caixa alinhados.'
  const base =
    diff > 0
      ? 'Resultado maior que o caixa: parte do lucro ainda não virou dinheiro.'
      : 'Caixa maior que o resultado: entrou mais dinheiro do que o lucro reconhecido.'
  return cause ? `${base} Principal fator: ${SHORT[cause]}.` : base
}

function ConversionPill({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted">—</span>
  const tone = value >= 1 ? 'bg-positive-soft text-positive' : value >= 0.5 ? 'bg-yellow-soft text-yellow' : 'bg-negative-soft text-negative'
  return (
    <span className={cn('inline-flex rounded-full px-2.5 py-1 text-xs font-medium tabular-nums', tone)}>
      {formatPercent(value, 0)}
    </span>
  )
}

function CausesList({ breakdown, total }: { breakdown: Breakdown; total: number }) {
  const base: { key: string; title: string; text: string; value: number }[] = CAUSES.map((c) => ({
    ...c,
    value: Math.round(breakdown[c.key] * 100) / 100,
  }))
  // diferença não explicada pelas contas (ex.: categorias atípicas em lançamentos) — mantém a soma igual ao total
  const rest = Math.round((total - base.reduce((t, c) => t + c.value, 0)) * 100) / 100
  base.push({
    key: 'outros',
    title: 'Outros ajustes',
    text: 'Lançamentos classificados em grupos atípicos da DRE (ex.: despesa em categoria de receita) ou arredondamentos.',
    value: rest,
  })
  const items = base.filter((c) => Math.abs(c.value) >= 0.01).sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  if (items.length === 0)
    return (
      <p className="rounded-sub bg-subtle p-4 text-sm text-muted">
        No período, tudo o que foi reconhecido na DRE também foi pago/recebido. Resultado e caixa estão alinhados.
      </p>
    )
  const max = Math.max(...items.map((i) => Math.abs(i.value)))
  return (
    <div className="flex flex-1 flex-col gap-3">
      <ul className="space-y-2.5">
        {items.map((c) => (
          <li key={c.key} className="rounded-sub bg-subtle p-3.5">
            <div className="flex items-start justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-sm font-medium">
                {c.value > 0 ? (
                  <ArrowUpRight size={14} className="shrink-0 text-brand" aria-hidden />
                ) : (
                  <ArrowDownLeft size={14} className="shrink-0 text-yellow" aria-hidden />
                )}
                {c.title}
              </span>
              <span className={cn('whitespace-nowrap text-sm font-semibold tabular-nums', c.value > 0 ? 'text-brand' : 'text-yellow')}>
                {c.value > 0 ? '+' : '−'}
                {formatBRL(Math.abs(c.value))}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-hatch">
              <div
                className={cn('h-full rounded-full', c.value > 0 ? 'bg-brand' : 'bg-yellow')}
                style={{ width: `${(Math.abs(c.value) / max) * 100}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-muted">{c.text}</p>
          </li>
        ))}
      </ul>
      <p className="mt-auto border-t border-line pt-3 text-xs text-muted">
        <span className="text-brand">+</span> aumenta o resultado em relação ao caixa ·{' '}
        <span className="text-yellow">−</span> aumenta o caixa em relação ao resultado. Soma das causas:{' '}
        <span className="font-semibold text-fg">{formatBRL(sumBy(items, (i) => i.value))}</span> (diferença total{' '}
        {formatBRL(total)}).
      </p>
    </div>
  )
}
