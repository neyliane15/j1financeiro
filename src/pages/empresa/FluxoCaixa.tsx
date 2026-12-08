import { useMemo, useState, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  Button,
  Card,
  CardHeader,
  CHART_COLORS,
  ChartTooltip,
  ConfirmDialog,
  CurrencyInput,
  EmptyState,
  HatchPattern,
  IconButton,
  Input,
  KpiCard,
  Modal,
  PageHeader,
  PeriodFilter,
  Select,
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
  useToast,
} from '@/components/ui'
import {
  ChartLegend,
  ChartSkeleton,
  FINANCE_KEYS,
  QueryError,
  TableSkeleton,
  compactBRL,
  friendlyError,
  monthTick,
  num,
  capFirst,
  sumBy,
  useCashFlowSeries,
  useCategories,
} from '@/components/empresa/shared'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate, monthLongLabel, todayISO } from '@/lib/format'
import { usePeriod } from '@/hooks/usePeriod'
import { unwrap, useActiveCompanyId, useInvalidatingMutation, useTable } from '@/hooks/useSupabaseQuery'
import type { CashTransaction, CashType } from '@/lib/types'

type Mode = 'realizado' | 'projetado'

export default function FluxoCaixa() {
  const period = usePeriod()
  const [mode, setMode] = useState<Mode>('realizado')
  const projected = mode === 'projetado'
  const flow = useCashFlowSeries(period, projected)

  const totals = useMemo(() => {
    const rows = flow.rows
    const entradas = sumBy(rows, (r) => r.entradas)
    const saidas = sumBy(rows, (r) => r.saidas)
    const entPrev = projected ? sumBy(rows, (r) => r.entradas_previstas) : 0
    const saiPrev = projected ? sumBy(rows, (r) => r.saidas_previstas) : 0
    return {
      entradas,
      saidas,
      entPrev,
      saiPrev,
      saldo: Math.round((entradas + entPrev - saidas - saiPrev) * 100) / 100,
      acumulado: rows.length ? rows[rows.length - 1].saldo_acumulado : flow.saldoInicial,
    }
  }, [flow.rows, flow.saldoInicial, projected])

  const loading = flow.isLoading

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fluxo de Caixa"
        subtitle={projected ? 'Realizado + previsto (contas em aberto por vencimento)' : 'Regime de caixa: valores efetivamente pagos e recebidos'}
        actions={
          <>
            <ModeToggle value={mode} onChange={setMode} />
            <PeriodFilter value={period} onChange={period.setPeriod} />
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title={projected ? 'Entradas (real + previsto)' : 'Entradas'}
          value={flow.isError ? '—' : totals.entradas + totals.entPrev}
          tone="positive"
          loading={loading}
          icon={<ArrowUpRight size={18} />}
          hint={projected ? `Previsto: ${formatBRL(totals.entPrev)}` : `Recebimentos em ${period.label}`}
        />
        <KpiCard
          title={projected ? 'Saídas (real + previsto)' : 'Saídas'}
          value={flow.isError ? '—' : totals.saidas + totals.saiPrev}
          tone="negative"
          loading={loading}
          icon={<ArrowDownLeft size={18} />}
          hint={projected ? `Previsto: ${formatBRL(totals.saiPrev)}` : `Pagamentos em ${period.label}`}
        />
        <KpiCard
          title="Saldo do período"
          value={flow.isError ? '—' : totals.saldo}
          tone={totals.saldo < 0 ? 'negative' : 'default'}
          loading={loading}
          hint="Entradas − saídas"
        />
        <KpiCard
          variant="accent"
          title="Saldo acumulado"
          value={flow.isError ? '—' : totals.acumulado}
          loading={loading}
          hint={`Inclui saldo anterior de ${formatBRL(flow.saldoInicial)}`}
        />
      </div>

      <Card>
        <CardHeader
          title="Entradas x Saídas"
          subtitle={period.label}
          actions={
            <ChartLegend
              items={[
                { label: 'Entradas', color: CHART_COLORS.white },
                ...(projected ? [{ label: 'Entradas previstas', color: 'rgba(255,255,255,.35)' }] : []),
                { label: 'Saídas', color: CHART_COLORS.orange },
                ...(projected ? [{ label: 'Saídas previstas', color: 'rgba(238,75,31,.4)' }] : []),
                { label: 'Saldo acumulado (eixo direito)', color: CHART_COLORS.yellow, line: true },
              ]}
            />
          }
        />
        {loading ? (
          <ChartSkeleton height={300} />
        ) : flow.isError ? (
          <QueryError error={flow.error} onRetry={() => void flow.refetch()} />
        ) : flow.rows.length === 0 ? (
          <EmptyState title="Sem movimentação no período" />
        ) : (
          <div className="h-[300px] w-full" role="img" aria-label="Gráfico de entradas, saídas e saldo acumulado por mês">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={flow.rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={6}>
                <HatchPattern />
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="month" {...axisProps} tickFormatter={monthTick} />
                <YAxis yAxisId="v" {...axisProps} width={64} tickFormatter={compactBRL} />
                <YAxis yAxisId="acc" orientation="right" {...axisProps} width={64} tickFormatter={compactBRL} domain={["auto", "auto"]} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,.04)' }}
                  content={
                    <ChartTooltip
                      labelFormatter={(l) => monthLongLabel(String(l))}
                      names={{
                        entradas: 'Entradas',
                        entradas_previstas: 'Entradas previstas',
                        saidas: 'Saídas',
                        saidas_previstas: 'Saídas previstas',
                        saldo_acumulado: 'Saldo acumulado',
                      }}
                    />
                  }
                />
                <Bar yAxisId="v" dataKey="entradas" stackId="e" fill={CHART_COLORS.white} radius={projected ? 0 : [8, 8, 0, 0]} maxBarSize={28} />
                {projected && (
                  <Bar yAxisId="v" dataKey="entradas_previstas" stackId="e" fill="rgba(255,255,255,.35)" radius={[8, 8, 0, 0]} maxBarSize={28} />
                )}
                <Bar yAxisId="v" dataKey="saidas" stackId="s" fill={CHART_COLORS.orange} radius={projected ? 0 : [8, 8, 0, 0]} maxBarSize={28} />
                {projected && (
                  <Bar yAxisId="v" dataKey="saidas_previstas" stackId="s" fill="rgba(238,75,31,.4)" radius={[8, 8, 0, 0]} maxBarSize={28} />
                )}
                <Line
                  yAxisId="acc"
                  type="monotone"
                  dataKey="saldo_acumulado"
                  stroke={CHART_COLORS.yellow}
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: CHART_COLORS.yellow, strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: CHART_COLORS.yellow, stroke: '#0B0B0C', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Resumo mensal" subtitle={projected ? 'Valores realizados e previstos' : 'Valores realizados'} />
        {loading ? (
          <TableSkeleton rows={6} />
        ) : flow.isError ? (
          <QueryError error={flow.error} onRetry={() => void flow.refetch()} />
        ) : (
          <Table aria-label="Fluxo de caixa mensal">
            <THead>
              <tr>
                <TH>Mês</TH>
                <TH align="right">Entradas</TH>
                {projected && <TH align="right">Entradas previstas</TH>}
                <TH align="right">Saídas</TH>
                {projected && <TH align="right">Saídas previstas</TH>}
                <TH align="right">Saldo</TH>
                <TH align="right">Saldo acumulado</TH>
              </tr>
            </THead>
            <TBody>
              <TR className="text-muted">
                <TD colSpan={projected ? 6 : 4} className="text-xs">
                  Saldo anterior ao período
                </TD>
                <TD numeric className={cn('text-xs', flow.saldoInicial < 0 && 'text-negative')}>
                  {formatBRL(flow.saldoInicial)}
                </TD>
              </TR>
              {flow.rows.map((r) => (
                <TR key={r.month}>
                  <TD className="whitespace-nowrap">{capFirst(monthLongLabel(r.month))}</TD>
                  <TD numeric tone="positive">
                    {formatBRL(r.entradas)}
                  </TD>
                  {projected && (
                    <TD numeric className="text-positive/70">
                      {formatBRL(r.entradas_previstas)}
                    </TD>
                  )}
                  <TD numeric tone="negative">
                    {formatBRL(r.saidas)}
                  </TD>
                  {projected && (
                    <TD numeric className="text-negative/70">
                      {formatBRL(r.saidas_previstas)}
                    </TD>
                  )}
                  <TD numeric tone={r.saldo < 0 ? 'negative' : undefined}>
                    {formatBRL(r.saldo)}
                  </TD>
                  <TD numeric className={cn('font-medium', r.saldo_acumulado < 0 && 'text-negative')}>
                    {formatBRL(r.saldo_acumulado)}
                  </TD>
                </TR>
              ))}
            </TBody>
            <TFoot>
              <tr>
                <TD>Total</TD>
                <TD numeric tone="positive">
                  {formatBRL(totals.entradas)}
                </TD>
                {projected && <TD numeric className="text-positive/70">{formatBRL(totals.entPrev)}</TD>}
                <TD numeric tone="negative">
                  {formatBRL(totals.saidas)}
                </TD>
                {projected && <TD numeric className="text-negative/70">{formatBRL(totals.saiPrev)}</TD>}
                <TD numeric tone={totals.saldo < 0 ? 'negative' : undefined}>
                  {formatBRL(totals.saldo)}
                </TD>
                <TD numeric className={cn(totals.acumulado < 0 && 'text-negative')}>
                  {formatBRL(totals.acumulado)}
                </TD>
              </tr>
            </TFoot>
          </Table>
        )}
      </Card>

      <CashTransactionsSection start={period.start} end={period.end} label={period.label} />
    </div>
  )
}

function ModeToggle({ value, onChange }: { value: Mode; onChange: (m: Mode) => void }) {
  const opts: { v: Mode; label: string }[] = [
    { v: 'realizado', label: 'Realizado' },
    { v: 'projetado', label: 'Projetado' },
  ]
  return (
    <div role="radiogroup" aria-label="Visão do fluxo" className="inline-flex items-center gap-0.5 rounded-full border border-edge bg-card p-1">
      {opts.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={cn(
            'h-7 rounded-full px-3.5 text-xs font-medium transition-colors',
            value === o.v ? 'bg-orange text-white' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Lançamentos avulsos (cash_transactions)
// ---------------------------------------------------------------------------

type TxRow = CashTransaction & { categories: { name: string } | null }

function CashTransactionsSection({ start, end, label }: { start: string; end: string; label: string }) {
  const toast = useToast()
  const list = useTable<TxRow>('cash_transactions', {
    key: ['cash_transactions', start, end],
    select: '*, categories(name)',
    range: { transaction_date: [start, end] },
    order: [{ column: 'transaction_date', ascending: false }, { column: 'created_at', ascending: false }],
  })
  const [editing, setEditing] = useState<TxRow | 'new' | null>(null)
  const [deleting, setDeleting] = useState<TxRow | null>(null)
  const del = useInvalidatingMutation(
    async (id: string) => unwrap(await supabase.from('cash_transactions').delete().eq('id', id)),
    FINANCE_KEYS,
  )

  const rows = list.data ?? []
  const ent = sumBy(rows.filter((r) => r.type === 'entrada'), (r) => r.amount)
  const sai = sumBy(rows.filter((r) => r.type === 'saida'), (r) => r.amount)

  return (
    <Card>
      <CardHeader
        title="Lançamentos avulsos"
        subtitle={`Movimentações de caixa sem conta a pagar/receber · ${label}`}
        actions={
          <Button size="sm" icon={<Plus size={15} />} onClick={() => setEditing('new')}>
            Novo lançamento
          </Button>
        }
      />
      {list.isLoading ? (
        <TableSkeleton rows={4} />
      ) : list.isError ? (
        <QueryError error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nenhum lançamento avulso no período"
          description="Use para registrar aportes, retiradas, tarifas e outras movimentações diretas de caixa."
        />
      ) : (
        <Table aria-label="Lançamentos avulsos">
          <THead>
            <tr>
              <TH>Data</TH>
              <TH>Descrição</TH>
              <TH>Categoria</TH>
              <TH>Tipo</TH>
              <TH align="right">Valor</TH>
              <TH align="right" className="relative">
                  <span className="sr-only">Ações</span>
                </TH>
            </tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id}>
                <TD className="whitespace-nowrap tabular-nums">{formatDate(r.transaction_date)}</TD>
                <TD className="min-w-[180px] font-medium">{r.description}</TD>
                <TD className="whitespace-nowrap">{r.categories?.name ?? <span className="text-muted">Sem categoria</span>}</TD>
                <TD>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium',
                      r.type === 'entrada' ? 'bg-positive-soft text-positive' : 'bg-negative-soft text-negative',
                    )}
                  >
                    {r.type === 'entrada' ? <ArrowUpRight size={12} /> : <ArrowDownLeft size={12} />}
                    {r.type === 'entrada' ? 'Entrada' : 'Saída'}
                  </span>
                </TD>
                <TD numeric tone={r.type === 'entrada' ? 'positive' : 'negative'} className="font-medium">
                  {r.type === 'saida' ? '−' : '+'}
                  {formatBRL(r.amount)}
                </TD>
                <TD align="right">
                  <div className="flex justify-end gap-1.5">
                    <IconButton size="sm" label="Editar" icon={<Pencil size={14} />} onClick={() => setEditing(r)} />
                    <IconButton
                      size="sm"
                      label="Excluir"
                      icon={<Trash2 size={14} />}
                      className="hover:border-negative/50 hover:text-negative"
                      onClick={() => setDeleting(r)}
                    />
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
          <TFoot>
            <tr>
              <TD colSpan={4} className="text-muted">
                {rows.length} {rows.length === 1 ? 'lançamento' : 'lançamentos'}
                <span className="ml-3 text-xs font-normal">
                  Entradas <span className="font-semibold text-positive">{formatBRL(ent)}</span> · Saídas{' '}
                  <span className="font-semibold text-negative">{formatBRL(sai)}</span>
                </span>
              </TD>
              <TD numeric className={cn(ent - sai < 0 && 'text-negative')}>
                {formatBRL(ent - sai)}
              </TD>
              <TD />
            </tr>
          </TFoot>
        </Table>
      )}

      {editing && <TxModal row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Excluir lançamento"
        message={
          deleting && (
            <>
              Deseja excluir <strong className="text-fg">{deleting.description}</strong> ({formatBRL(deleting.amount)})?
            </>
          )
        }
        confirmLabel="Excluir"
        loading={del.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return
          try {
            await del.mutateAsync(deleting.id)
            toast.success('Lançamento excluído.')
            setDeleting(null)
          } catch (e) {
            toast.error(friendlyError(e))
          }
        }}
      />
    </Card>
  )
}

function TxModal({ row, onClose }: { row: TxRow | null; onClose: () => void }) {
  const toast = useToast()
  const categories = useCategories()
  const [type, setType] = useState<CashType>(row?.type ?? 'entrada')
  const [date, setDate] = useState(row?.transaction_date ?? todayISO())
  const [description, setDescription] = useState(row?.description ?? '')
  const [categoryId, setCategoryId] = useState(row?.category_id ?? '')
  const [amount, setAmount] = useState<number | null>(row ? num(row.amount) : null)
  const [errors, setErrors] = useState<{ date?: string; description?: string; amount?: string }>({})

  const catOptions = categories.data.filter((c) => c.type === (type === 'entrada' ? 'receita' : 'despesa'))

  const companyId = useActiveCompanyId()
  const mut = useInvalidatingMutation(async (payload: Record<string, unknown>) => {
    if (row) return unwrap(await supabase.from('cash_transactions').update(payload).eq('id', row.id))
    // company_id explícito: o admin não tem empresa no perfil (default current_company_id() = null)
    if (!companyId) throw new Error('Nenhuma empresa selecionada.')
    return unwrap(await supabase.from('cash_transactions').insert({ ...payload, company_id: companyId }))
  }, FINANCE_KEYS)

  async function submit(ev: FormEvent) {
    ev.preventDefault()
    const e: typeof errors = {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) e.date = 'Informe a data.'
    if (!description.trim()) e.description = 'Informe a descrição.'
    if (amount === null || !(amount > 0)) e.amount = 'O valor deve ser maior que zero.'
    setErrors(e)
    if (Object.keys(e).length) return
    try {
      await mut.mutateAsync({
        transaction_date: date,
        description: description.trim(),
        category_id: categoryId || null,
        type,
        amount,
      })
      toast.success(row ? 'Lançamento atualizado.' : 'Lançamento criado.')
      onClose()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  return (
    <Modal
      open
      onClose={mut.isPending ? () => {} : onClose}
      title={row ? 'Editar lançamento' : 'Novo lançamento avulso'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form="tx-form" loading={mut.isPending}>
            {row ? 'Salvar alterações' : 'Cadastrar'}
          </Button>
        </>
      }
    >
      <form id="tx-form" noValidate onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-xs font-medium text-muted">
            Tipo<span className="ml-0.5 text-orange">*</span>
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {(['entrada', 'saida'] as CashType[]).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                onClick={() => {
                  setType(t)
                  setCategoryId('')
                }}
                className={cn(
                  'inline-flex h-11 items-center justify-center gap-2 rounded-field border text-sm font-medium transition-colors',
                  type === t
                    ? t === 'entrada'
                      ? 'border-positive bg-positive-soft text-positive'
                      : 'border-negative bg-negative-soft text-negative'
                    : 'border-edge bg-subtle text-muted hover:text-fg',
                )}
              >
                {t === 'entrada' ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />}
                {t === 'entrada' ? 'Entrada' : 'Saída'}
              </button>
            ))}
          </div>
        </fieldset>
        <Input
          label="Descrição"
          required
          autoFocus
          containerClassName="sm:col-span-2"
          value={description}
          maxLength={200}
          error={errors.description}
          onChange={(e) => {
            setDescription(e.target.value)
            setErrors((x) => ({ ...x, description: undefined }))
          }}
        />
        <Input
          type="date"
          label="Data"
          required
          value={date}
          error={errors.date}
          onChange={(e) => {
            setDate(e.target.value)
            setErrors((x) => ({ ...x, date: undefined }))
          }}
        />
        <CurrencyInput
          label="Valor"
          required
          value={amount}
          error={errors.amount}
          onValueChange={(v) => {
            setAmount(v)
            setErrors((x) => ({ ...x, amount: undefined }))
          }}
        />
        <Select
          label="Categoria"
          containerClassName="sm:col-span-2"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          placeholder="Sem categoria"
          options={catOptions.map((c) => ({ value: c.id, label: c.name }))}
          hint="A categoria define em qual linha da DRE o lançamento aparece."
        />
      </form>
    </Modal>
  )
}
