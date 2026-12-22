import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowLeft, ClipboardList, Download, FileSpreadsheet, FileText, Lock, Pencil, Plus, Search, Trash2, Upload, Wallet } from 'lucide-react'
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
import { MoverSaidasBanner } from '@/components/cliente/MoverSaidasBanner'
import { ClientNotFound } from '@/components/cliente/ClientNotFound'
import { ClientSelector } from '@/components/cliente/ClientSelector'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { downloadCsv } from '@/components/cliente/csv'
import { buildPlanilhaCsv, buildPlanilhaXlsx, downloadBlob } from '@/components/cliente/excel'
import { CustosJ1Panel } from '@/components/cliente/CustosJ1Panel'
import { ParcelasAReceber } from '@/components/cliente/ParcelasAReceber'
import { ImportPlanilhaModal } from '@/components/cliente/ImportPlanilhaModal'
import { ObraPlanilhaHeader, ReadOnlyBanner, isReadOnlyClient } from '@/components/cliente/ObraHeader'
import { isObra, useClientCash, useInvalidateCliente, useObraCosts } from '@/components/cliente/queries'
import { clientStatus } from '@/components/cliente/status'
import type { PlanilhaExportHeader } from '@/components/cliente/planilha'
import { useClientRoute } from '@/components/cliente/useClientRoute'
import { matchesSearch, slugify } from '@/components/cliente/utils'
import { PaymentCell, paymentText } from '@/components/cliente/PaymentCell'
import { bankLabel } from '@/lib/payment'
import { matchPreset, periodBounds, presetPeriod, type Period } from '@/hooks/usePeriod'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import { CLIENT_STATUS_LABEL, type CashType, type ClientCashView } from '@/lib/types'

/** Conta bancária do lançamento (colunas da migration 0006 na client_cash_view). */
const cashBank = (r: ClientCashView) =>
  r.bank_account_name ? bankLabel({ name: r.bank_account_name, bank_name: r.bank_name }) : null

type TypeFilter = 'todos' | CashType
type Tab = 'lancamentos' | 'custos'

const BUDGET_LOCK_MSG = 'Gerado pelo orçamento — edite no Orçamento'
const RECEIVABLE_LOCK_MSG = 'Parcela recebida no Contas a Receber — altere por lá'

const compactBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v)

const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + formatBRL(Math.abs(v))

export default function CaixaCliente() {
  const toast = useToast()
  const { id, clients, client } = useClientRoute()
  const cash = useClientCash(id)
  const obraCosts = useObraCosts(id)
  const invalidate = useInvalidateCliente()
  const [tab, setTab] = useState<Tab>('lancamentos')
  const [importOpen, setImportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [reporting, setReporting] = useState(false)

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
          matchesSearch(search, r.category, r.subcategory, r.description, r.supplier, r.payment_method, r.notes, r.bank_account_name, r.bank_name),
      ),
    [periodRows, type, category, search],
  )

  const categories = useMemo(
    () => Array.from(new Set(rows.map((r) => r.category))).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [rows],
  )
  const subcategories = useMemo(
    () => Array.from(new Set(rows.map((r) => r.subcategory).filter((x): x is string => !!x))),
    [rows],
  )
  const suppliers = useMemo(
    () =>
      Array.from(new Set(rows.filter((r) => !r.party_id).map((r) => r.supplier).filter((x): x is string => !!x))).sort(
        (a, b) => a.localeCompare(b, 'pt-BR'),
      ),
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
  if (!client) return <ClientNotFound title="Caixa da Obra" />

  const readOnly = isReadOnlyClient(client)

  function exportHeader(): PlanilhaExportHeader {
    return {
      cliente: client!.name,
      obra: client!.obra_name ?? '',
      inicio: client!.start_date ? formatDate(client!.start_date) : '',
      caixa: client!.cash_number ?? '',
      data: formatDate(todayISO()),
      status: CLIENT_STATUS_LABEL[clientStatus(client!)],
    }
  }
  const exportEntries = () =>
    tableRows.map((r) => ({
      entry_date: r.entry_date,
      supplier: r.supplier,
      category: r.category,
      subcategory: r.subcategory,
      description: r.description,
      payment_method: paymentText(r.payment_method, cashBank(r)),
      entrada: r.entrada,
      saida: r.saida,
      caixa: r.caixa,
      notes: r.notes,
    }))
  const fileBase = () => `prumo-caixa-${slugify(client!.name)}-${todayISO()}`

  function exportCsv() {
    if (!client) return
    downloadCsv(`${fileBase()}.csv`, buildPlanilhaCsv(exportHeader(), exportEntries()))
  }

  async function exportXlsx() {
    if (!client) return
    setExporting(true)
    try {
      downloadBlob(`${fileBase()}.xlsx`, await buildPlanilhaXlsx(exportHeader(), exportEntries()))
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setExporting(false)
    }
  }

  /** Relatório para o cliente: o caixa completo da obra (todos os lançamentos, saldo acumulado). */
  async function exportRelatorio() {
    if (!client) return
    setReporting(true)
    try {
      const [{ buildRelatorioCaixa }, { default: logo }] = await Promise.all([
        import('@/components/cliente/relatorioCaixa'),
        import('@/assets/j1-logo.png?inline'),
      ])
      const doc = await buildRelatorioCaixa({
        header: {
          cliente: client.name,
          obra: client.obra_name ?? '',
          caixa: client.cash_number ?? '',
          inicioISO: client.start_date,
          dataISO: todayISO(),
        },
        entries: rows.map((r) => ({
          entry_date: r.entry_date,
          supplier: r.supplier,
          category: r.category,
          subcategory: r.subcategory,
          description: r.description,
          payment_method: r.payment_method,
          entrada: r.entrada,
          saida: r.saida,
          caixa: r.caixa,
          notes: r.notes,
        })),
        logo,
      })
      doc.save(`resumo-caixa-de-obra-${slugify(client.obra_name || client.name)}-${todayISO()}.pdf`)
      toast.success('Relatório gerado.')
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setReporting(false)
    }
  }

  function openNew() {
    setEditing(null)
    setModalOpen(true)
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
        title="Caixa da Obra"
        subtitle={client.address || 'Entradas e saídas da obra'}
        actions={
          <>
            <ClientSelector clients={(clients.data ?? []).filter((c) => isObra(c) || c.id === id)} currentId={id} section="caixa" />
            <Button
              variant="outline"
              icon={<FileText size={16} />}
              loading={reporting}
              onClick={() => void exportRelatorio()}
              title="Resumo de Caixa de Obra em PDF (todos os lançamentos) para enviar ao cliente"
            >
              Relatório
            </Button>
            <div
              role="group"
              aria-label="Exportar lançamentos"
              className="inline-flex h-10 items-center rounded-full border border-edge text-sm font-medium text-fg"
            >
              <span className="flex items-center pl-4 pr-1 text-muted" aria-hidden="true">
                <Download size={16} />
              </span>
              <button
                type="button"
                aria-label="Exportar CSV"
                title="Exportar lançamentos filtrados em CSV (layout da planilha)"
                onClick={exportCsv}
                disabled={!tableRows.length}
                className="h-full px-3 transition-colors hover:text-white disabled:opacity-50"
              >
                CSV
              </button>
              <span className="h-5 w-px bg-edge" aria-hidden="true" />
              <button
                type="button"
                aria-label="Exportar Excel"
                title="Exportar lançamentos filtrados em Excel (.xlsx, layout da planilha)"
                onClick={() => void exportXlsx()}
                disabled={!tableRows.length || exporting}
                className="inline-flex h-full items-center gap-1.5 pl-3 pr-4 transition-colors hover:text-white disabled:opacity-50"
              >
                <FileSpreadsheet size={15} className="text-brand" aria-hidden="true" />
                {exporting ? 'Gerando…' : 'Excel'}
              </button>
            </div>
            {!readOnly && (
              <>
                <Button
                  variant="outline"
                  icon={<Upload size={16} />}
                  onClick={() => setImportOpen(true)}
                  aria-label="Importar planilha"
                  title="Importar planilha (.xlsx ou .csv)"
                >
                  Importar
                </Button>
                <Button icon={<Plus size={16} />} onClick={openNew}>
                  Novo lançamento
                </Button>
              </>
            )}
          </>
        }
      />

      <ReadOnlyBanner client={client} />
      <MoverSaidasBanner clientId={client.id} readOnly={readOnly} />
      <ObraPlanilhaHeader client={client} />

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
            <MiniKpi
              tone="yellow"
              label="Custos J1 na obra"
              value={formatBRL(obraCosts.data?.total_custos_j1 ?? client.custos_j1 ?? 0)}
              hint="Não abatem o caixa"
            />
            <MiniKpi
              tone="brand"
              label="Custo total da obra"
              value={formatBRL(obraCosts.data?.custo_total_obra ?? client.custo_total_obra ?? client.total_saidas)}
              hint="Caixinha + custos J1"
            />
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
                  <HatchPattern id="hatch-brand" color="rgba(255,255,255,0.28)" size={7} strokeWidth={1.5} />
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
                    fill="url(#hatch-brand)"
                    activeDot={{ r: 5, fill: '#FFFFFF', stroke: '#FFC72C', strokeWidth: 2 }}
                    dot={chartData.length === 1 ? { r: 4, fill: '#FFC72C' } : false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </Card>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <SegmentedControl<Tab>
          label="Seção do caixa"
          size="md"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'lancamentos', label: 'Lançamentos' },
            { value: 'custos', label: 'Custos J1 na obra' },
          ]}
        />
      </div>

      {tab === 'custos' ? (
        <div className="mt-4">
          <CustosJ1Panel client={client} saidasCaixinha={client.total_saidas} />
        </div>
      ) : (
      <>
      <ParcelasAReceber clientId={client.id} />
      {/* Lançamentos */}
      <Card className="mt-4">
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
            placeholder="Buscar por favorecido, descrição, categoria..."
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
            description={
              readOnly
                ? 'Esta obra não tem lançamentos.'
                : 'Registre a entrada do cliente (à vista ou em parcelas) ou importe a planilha de caixa. As saídas vêm dos itens comprados do Orçamento.'
            }
            action={
              readOnly ? undefined : (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button icon={<Plus size={16} />} onClick={openNew}>
                    Novo lançamento
                  </Button>
                  <Button variant="outline" icon={<Upload size={16} />} onClick={() => setImportOpen(true)}>
                    Importar planilha
                  </Button>
                </div>
              )
            }
          />
        ) : (
          <Table aria-label="Lançamentos do caixa">
            <THead>
              <tr>
                <TH>Data</TH>
                <TH>Favorecido (Fornecedor)</TH>
                <TH>Categoria</TH>
                <TH>Sub-categoria</TH>
                <TH>Descrição</TH>
                <TH>Pgto</TH>
                <TH align="right">Crédito</TH>
                <TH align="right">Débito</TH>
                <TH align="right">Saldo</TH>
                <TH align="right">
                  <span className="sr-only">Ações</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {tableRows.length === 0 ? (
                <TEmpty colSpan={10}>Nenhum lançamento corresponde aos filtros.</TEmpty>
              ) : (
                tableRows.map((r) => {
                  const fromReceivable = !!r.receivable_id
                  const locked = !!r.budget_item_id || fromReceivable
                  const lockMsg = fromReceivable ? RECEIVABLE_LOCK_MSG : BUDGET_LOCK_MSG
                  return (
                    <TR key={r.id}>
                      <TD className="whitespace-nowrap tabular-nums">{formatDate(r.entry_date)}</TD>
                      <TD className="min-w-[140px]">
                        {r.supplier ? (
                          <span>
                            {r.supplier}
                            {r.party_id && (
                              <span
                                className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-brand align-middle"
                                title="Vinculado ao cadastro"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </TD>
                      <TD className="whitespace-nowrap">{r.category}</TD>
                      <TD className="whitespace-nowrap">{r.subcategory || <span className="text-muted">—</span>}</TD>
                      <TD className="min-w-[180px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn(!r.description && 'text-muted')}>{r.description || '—'}</span>
                          {fromReceivable && (
                            <Link to="/empresa/contas-receber" title="Ver no Contas a Receber">
                              <Badge variant="recebido" icon={<ClipboardList size={11} />}>
                                Contas a Receber
                              </Badge>
                            </Link>
                          )}
                          {!!r.budget_item_id && (
                            <Link to={`/cliente/${client.id}/orcamento`} title="Ver no Orçamento">
                              <Badge variant="comprado" icon={<ClipboardList size={11} />}>
                                Orçamento
                              </Badge>
                            </Link>
                          )}
                        </div>
                        {r.notes && <span className="mt-0.5 block text-xs text-muted">{r.notes}</span>}
                      </TD>
                      <TD className="whitespace-nowrap">
                        <PaymentCell method={r.payment_method} bank={cashBank(r)} />
                      </TD>
                      <TD numeric tone={r.entrada ? 'positive' : 'muted'} title={r.entrada ? signed(r.valor) : undefined}>
                        {r.entrada ? formatBRL(r.entrada) : '—'}
                      </TD>
                      <TD numeric tone={r.saida ? 'negative' : 'muted'} title={r.saida ? signed(r.valor) : undefined}>
                        {r.saida ? formatBRL(r.saida) : '—'}
                      </TD>
                      <TD numeric className={cn('font-semibold', r.caixa < 0 ? 'text-negative' : 'text-fg')}>
                        {formatBRL(r.caixa)}
                      </TD>
                      <TD align="right" className="whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {readOnly ? (
                            <span title="Obra somente leitura" className="text-muted">
                              <Lock size={14} aria-label="Somente leitura" />
                            </span>
                          ) : locked ? (
                            <>
                              <span title={lockMsg} className="inline-flex">
                                <IconButton
                                  size="sm"
                                  label={`Editar lançamento (bloqueado: ${lockMsg})`}
                                  title={lockMsg}
                                  icon={<Pencil size={14} />}
                                  disabled
                                  className="pointer-events-none"
                                />
                              </span>
                              <span title={lockMsg} className="inline-flex">
                                <IconButton
                                  size="sm"
                                  label={`Excluir lançamento (bloqueado: ${lockMsg})`}
                                  title={lockMsg}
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
                  <TD colSpan={6} className="text-muted">
                    Totais {filtersActive ? '(filtrados)' : ''}
                  </TD>
                  <TD numeric tone="positive">
                    {formatBRL(totals.entrada)}
                  </TD>
                  <TD numeric tone="negative" title={`Resultado: ${signed(totals.valor)}`}>
                    {formatBRL(totals.saida)}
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
      </>
      )}

      <CashEntryModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        client={client}
        entry={editing}
        categories={categories}
        subcategories={subcategories}
        suppliers={suppliers}
      />

      <ImportPlanilhaModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        client={client}
        currentBalance={saldoAtual}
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
