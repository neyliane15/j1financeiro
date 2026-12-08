import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowLeft, ClipboardList, Download, Lock, Pencil, Plus, Search, Trash2, Wallet } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ChartTooltip,
  ConfirmDialog,
  EmptyState,
  HatchPattern,
  IconButton,
  Input,
  PageHeader,
  PageSpinner,
  PeriodFilter,
  Select,
  Table,
  TBody,
  TD,
  TEmpty,
  TFoot,
  TH,
  THead,
  TR,
  useToast,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { CashEntryModal } from '@/components/cliente/CashEntryModal'
import { MiniKpi } from '@/components/cliente/MiniKpi'
import { ClientNotFound } from '@/components/cliente/ClientNotFound'
import { ClientSelector } from '@/components/cliente/ClientSelector'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { buildCsv, downloadCsv } from '@/components/cliente/csv'
import { useClientCash, useInvalidateCliente } from '@/components/cliente/queries'
import { useClientRoute } from '@/components/cliente/useClientRoute'
import { matchesSearch, slugify } from '@/components/cliente/utils'
import { matchPreset, periodBounds, presetPeriod, type Period } from '@/hooks/usePeriod'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { CashType, ClientCashView } from '@/lib/types'

type TypeFilter = 'todos' | CashType

const BUDGET_LOCK_MSG = 'Gerado pelo orçamento — edite no Orçamento'

const compactBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v)

const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + formatBRL(Math.abs(v))

export default function CaixaCliente() {
  const toast = useToast()
  const { id, clients, client } = useClientRoute()
  const cash = useClientCash(id)
  const invalidate = useInvalidateCliente()

  const [period, setPeriod] = useState<Period>(() => presetPeriod('ALL'))
  const [type, setType] = useState<TypeFilter>('todos')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ClientCashView | null>(null)
  const [deleting, setDeleting] = useState<ClientCashView | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)

  const rows = useMemo(() => cash.data ?? [], [cash.data])
  const isAll = matchPreset(period) === 'ALL'
  const bounds = useMemo(() => periodBounds(period), [period])

  // Período aplica-se a KPIs, gráfico e tabela; tipo/categoria/busca apenas à tabela.
  const periodRows = useMemo(
    () => (isAll ? rows : rows.filter((r) => r.entry_date >= bounds.start && r.entry_date <= bounds.end)),
    [rows, isAll, bounds],
  )

  const tableRows = useMemo(
    () =>
      periodRows.filter(
        (r) =>
          (type === 'todos' || r.type === type) &&
          (!category || r.category === category) &&
          matchesSearch(search, r.category, r.description),
      ),
    [periodRows, type, category, search],
  )

  const categories = useMemo(
    () => Array.from(new Set(rows.map((r) => r.category))).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [rows],
  )

  const kpis = useMemo(() => {
    let entradas = 0
    let saidas = 0
    let orcamento = 0
    for (const r of periodRows) {
      entradas += r.entrada
      saidas += r.saida
      if (r.budget_item_id) orcamento += r.saida
    }
    return { entradas, saidas, orcamento, count: periodRows.length }
  }, [periodRows])

  const totals = useMemo(
    () =>
      tableRows.reduce(
        (acc, r) => ({ entrada: acc.entrada + r.entrada, saida: acc.saida + r.saida, valor: acc.valor + r.valor }),
        { entrada: 0, saida: 0, valor: 0 },
      ),
    [tableRows],
  )

  // Evolução do caixa: saldo acumulado ao fim de cada dia
  const chartData = useMemo(() => {
    const byDate = new Map<string, number>()
    for (const r of periodRows) byDate.set(r.entry_date, r.caixa)
    return Array.from(byDate, ([date, caixa]) => ({ date, caixa }))
  }, [periodRows])

  const saldoAtual = rows.length ? rows[rows.length - 1].caixa : (client?.saldo ?? 0)
  const saldoPeriodo = kpis.entradas - kpis.saidas
  const filtersActive = type !== 'todos' || !!category || !!search

  if (clients.isLoading) return <PageSpinner />
  if (clients.isError)
    return (
      <Card>
        <QueryError error={clients.error} onRetry={() => void clients.refetch()} />
      </Card>
    )
  if (!client) return <ClientNotFound title="Caixa do Cliente" />

  function exportCsv() {
    if (!client) return
    const csv = buildCsv(
      ['Data', 'Categoria', 'Descrição', 'Entrada', 'Saída', 'Valor', 'Caixa'],
      tableRows.map((r) => [
        formatDate(r.entry_date),
        r.category,
        r.description ?? '',
        r.entrada || null,
        r.saida || null,
        r.valor,
        r.caixa,
      ]),
    )
    downloadCsv(`prumo-caixa-${slugify(client.name)}-${todayISO()}.csv`, csv)
  }

  async function handleDelete() {
    if (!deleting) return
    setDeletingBusy(true)
    try {
      const { error } = await supabase.from('client_cash_entries').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Lançamento excluído.')
      setDeleting(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setDeletingBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumb={
          <Link to="/cliente" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft size={14} /> Clientes
          </Link>
        }
        title="Caixa do Cliente"
        subtitle={client.address || 'Entradas e saídas da obra'}
        actions={
          <>
            <ClientSelector clients={clients.data ?? []} currentId={id} section="caixa" />
            <Button
              variant="outline"
              icon={<Download size={16} />}
              onClick={exportCsv}
              disabled={!tableRows.length}
              title="Exportar lançamentos filtrados em CSV"
            >
              Exportar CSV
            </Button>
            <Button
              icon={<Plus size={16} />}
              onClick={() => {
                setEditing(null)
                setModalOpen(true)
              }}
            >
              Novo lançamento
            </Button>
          </>
        }
      />

      {/* Topo estilo referência */}
      <Card className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
        <div className="flex flex-col">
          <CardHeader
            className="mb-4"
            title={client.name}
            subtitle={isAll ? 'Todo o período' : `${formatDate(bounds.start)} a ${formatDate(bounds.end)}`}
            actions={
              <Link
                to={`/cliente/${client.id}/orcamento`}
                aria-label="Abrir orçamento"
                title="Abrir orçamento"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-edge text-fg transition-colors hover:bg-hover"
              >
                <ClipboardList size={17} />
              </Link>
            }
          />
          <span className="text-sm text-muted">Resultado do período</span>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span
              className={cn(
                'text-[32px] font-semibold leading-none tracking-tight tabular-nums sm:text-[36px]',
                saldoPeriodo < 0 && 'text-negative',
              )}
            >
              {formatBRL(saldoPeriodo)}
            </span>
            {kpis.entradas > 0 && (
              <Badge variant={saldoPeriodo >= 0 ? 'up' : 'down'}>
                {Math.round((kpis.saidas / kpis.entradas) * 100)}% gasto
              </Badge>
            )}
          </div>
          <div className="mt-6 grid flex-1 grid-cols-2 gap-3">
            <MiniKpi tone="green" label="Total entradas" value={formatBRL(kpis.entradas)} valueClass="text-positive" />
            <MiniKpi tone="red" label="Total saídas" value={formatBRL(kpis.saidas)} valueClass="text-negative" />
            <MiniKpi tone="orange" label="Saídas por orçamento" value={formatBRL(kpis.orcamento)} />
            <MiniKpi tone="white" label="Nº lançamentos" value={String(kpis.count)} />
          </div>
        </div>

        <Card variant="accent" className="flex min-h-[320px] flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="text-sm text-white/85">Saldo atual</span>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <span className="text-[34px] font-semibold leading-none tracking-tight tabular-nums sm:text-[40px]">
                  {formatBRL(saldoAtual)}
                </span>
                {saldoAtual < 0 && <Badge variant="light">Saldo negativo</Badge>}
              </div>
            </div>
            <PeriodFilter value={period} onChange={setPeriod} className="[&>div]:border-white/25 [&>div]:bg-black/15 [&_button:not(.bg-white)]:text-white/80" />
          </div>
          <div className="mt-4 min-h-[200px] flex-1" aria-label="Evolução do caixa" role="img">
            {cash.isLoading ? (
              <div className="h-full animate-pulse rounded-sub bg-black/10" />
            ) : chartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-white/80">
                Sem lançamentos no período.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minHeight={200}>
                <AreaChart data={chartData} margin={{ top: 10, right: 6, left: 0, bottom: 0 }}>
                  <HatchPattern id="hatch-orange" color="rgba(255,255,255,0.28)" size={7} strokeWidth={1.5} />
                  <CartesianGrid stroke="rgba(255,255,255,0.18)" strokeDasharray="4 4" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(d: string) => formatDate(d).slice(0, 5)}
                    tick={{ fill: 'rgba(255,255,255,0.8)', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    width={48}
                    tickFormatter={compactBRL}
                    tick={{ fill: 'rgba(255,255,255,0.8)', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ stroke: 'rgba(255,255,255,0.6)', strokeWidth: 1 }}
                    content={<ChartTooltip labelFormatter={(l) => formatDate(String(l))} names={{ caixa: 'Caixa' }} />}
                  />
                  <Area
                    type="linear"
                    dataKey="caixa"
                    name="Caixa"
                    stroke="#FFC72C"
                    strokeWidth={2.5}
                    fill="url(#hatch-orange)"
                    activeDot={{ r: 5, fill: '#FFFFFF', stroke: '#FFC72C', strokeWidth: 2 }}
                    dot={chartData.length === 1 ? { r: 4, fill: '#FFC72C' } : false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </Card>

      {/* Lançamentos */}
      <Card className="mt-5">
        <CardHeader
          title="Lançamentos"
          subtitle={`${tableRows.length} de ${periodRows.length} lançamento(s) ${isAll ? '' : 'no período'}`}
          actions={
            <SegmentedControl<TypeFilter>
              label="Filtrar por tipo"
              value={type}
              onChange={setType}
              options={[
                { value: 'todos', label: 'Todos' },
                { value: 'entrada', label: 'Entradas' },
                { value: 'saida', label: 'Saídas' },
              ]}
            />
          }
        />
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <Input
            aria-label="Buscar lançamento"
            placeholder="Buscar por descrição ou categoria"
            leftIcon={<Search size={16} />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            containerClassName="flex-1"
            className="rounded-full"
          />
          <Select
            aria-label="Filtrar por categoria"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Todas as categorias"
            options={categories.map((c) => ({ value: c, label: c }))}
            containerClassName="sm:w-64"
            className="rounded-full"
          />
          {filtersActive && (
            <Button
              variant="ghost"
              onClick={() => {
                setType('todos')
                setCategory('')
                setSearch('')
              }}
            >
              Limpar filtros
            </Button>
          )}
        </div>

        {cash.isError ? (
          <QueryError error={cash.error} onRetry={() => void cash.refetch()} />
        ) : cash.isLoading ? (
          <PageSpinner />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Wallet size={22} />}
            title="Nenhum lançamento"
            description="Registre o aporte do cliente ou a primeira despesa da obra. Itens comprados do orçamento aparecem aqui automaticamente."
            action={
              <Button
                icon={<Plus size={16} />}
                onClick={() => {
                  setEditing(null)
                  setModalOpen(true)
                }}
              >
                Novo lançamento
              </Button>
            }
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>Data</TH>
                <TH>Categoria</TH>
                <TH>Descrição</TH>
                <TH align="right">Entrada</TH>
                <TH align="right">Saída</TH>
                <TH align="right">Valor</TH>
                <TH align="right">Caixa</TH>
                <TH align="right">
                  <span className="sr-only">Ações</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {tableRows.length === 0 ? (
                <TEmpty colSpan={8}>Nenhum lançamento corresponde aos filtros.</TEmpty>
              ) : (
                tableRows.map((r) => {
                  const locked = !!r.budget_item_id
                  return (
                    <TR key={r.id}>
                      <TD className="whitespace-nowrap tabular-nums">{formatDate(r.entry_date)}</TD>
                      <TD className="whitespace-nowrap">{r.category}</TD>
                      <TD className="min-w-[200px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn(!r.description && 'text-muted')}>{r.description || '—'}</span>
                          {locked && (
                            <Link to={`/cliente/${client.id}/orcamento`} title="Ver no Orçamento">
                              <Badge variant="comprado" icon={<ClipboardList size={11} />}>
                                Orçamento
                              </Badge>
                            </Link>
                          )}
                        </div>
                      </TD>
                      <TD numeric tone={r.entrada ? 'positive' : 'muted'}>
                        {r.entrada ? formatBRL(r.entrada) : '—'}
                      </TD>
                      <TD numeric tone={r.saida ? 'negative' : 'muted'}>
                        {r.saida ? formatBRL(r.saida) : '—'}
                      </TD>
                      <TD numeric tone={r.valor >= 0 ? 'positive' : 'negative'} className="font-medium">
                        {signed(r.valor)}
                      </TD>
                      <TD numeric className={cn('font-semibold', r.caixa < 0 ? 'text-negative' : 'text-fg')}>
                        {formatBRL(r.caixa)}
                      </TD>
                      <TD align="right" className="whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {locked ? (
                            <>
                              <span title={BUDGET_LOCK_MSG} className="inline-flex">
                                <IconButton
                                  size="sm"
                                  label={`Editar lançamento (bloqueado: ${BUDGET_LOCK_MSG})`}
                                  title={BUDGET_LOCK_MSG}
                                  icon={<Pencil size={14} />}
                                  disabled
                                  className="pointer-events-none"
                                />
                              </span>
                              <span title={BUDGET_LOCK_MSG} className="inline-flex">
                                <IconButton
                                  size="sm"
                                  label={`Excluir lançamento (bloqueado: ${BUDGET_LOCK_MSG})`}
                                  title={BUDGET_LOCK_MSG}
                                  icon={<Lock size={14} />}
                                  disabled
                                  className="pointer-events-none"
                                />
                              </span>
                            </>
                          ) : (
                            <>
                              <IconButton
                                size="sm"
                                label="Editar lançamento"
                                icon={<Pencil size={14} />}
                                onClick={() => {
                                  setEditing(r)
                                  setModalOpen(true)
                                }}
                              />
                              <IconButton
                                size="sm"
                                label="Excluir lançamento"
                                icon={<Trash2 size={14} />}
                                onClick={() => setDeleting(r)}
                                className="hover:border-negative/50 hover:text-negative"
                              />
                            </>
                          )}
                        </div>
                      </TD>
                    </TR>
                  )
                })
              )}
            </TBody>
            {tableRows.length > 0 && (
              <TFoot>
                <tr>
                  <TD colSpan={3} className="text-muted">
                    Totais {filtersActive ? '(filtrados)' : ''}
                  </TD>
                  <TD numeric tone="positive">
                    {formatBRL(totals.entrada)}
                  </TD>
                  <TD numeric tone="negative">
                    {formatBRL(totals.saida)}
                  </TD>
                  <TD numeric tone={totals.valor >= 0 ? 'positive' : 'negative'}>
                    {signed(totals.valor)}
                  </TD>
                  <TD numeric className={cn(saldoAtual < 0 && 'text-negative')} title="Saldo atual do caixa">
                    {formatBRL(saldoAtual)}
                  </TD>
                  <TD />
                </tr>
              </TFoot>
            )}
          </Table>
        )}
      </Card>

      <CashEntryModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        client={client}
        entry={editing}
        categories={categories}
      />

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={deletingBusy}
        title="Excluir lançamento"
        confirmLabel="Excluir"
        message={
          deleting && (
            <p>
              Excluir o lançamento de <strong className="text-fg">{formatDate(deleting.entry_date)}</strong> (
              {deleting.category}) no valor de{' '}
              <strong className="text-fg">{formatBRL(deleting.amount)}</strong>? O saldo do caixa será recalculado.
            </p>
          )
        }
      />
    </div>
  )
}
