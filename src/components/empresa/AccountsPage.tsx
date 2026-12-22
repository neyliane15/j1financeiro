import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertCircle, CheckCircle2, FileDown, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  CurrencyInput,
  EmptyState,
  IconButton,
  Input,
  KpiCard,
  Modal,
  PageHeader,
  PeriodFilter,
  Select,
  StatusBadge,
  Table,
  TBody,
  TD,
  TFoot,
  TH,
  THead,
  TR,
  Textarea,
  cn,
  useToast,
} from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate, parseISODate, todayISO } from '@/lib/format'
import { ALL_START, presetPeriod, toMonthKey, usePeriod } from '@/hooks/usePeriod'
import { unwrap, useActiveCompanyId, useInvalidatingMutation, useTable } from '@/hooks/useSupabaseQuery'
import { formUnitDefault, unitEq, useBusinessUnit } from '@/hooks/useBusinessUnit'
import type { Category, Client } from '@/lib/types'
import { bankLabel, isBankDebit, needsBank } from '@/lib/payment'
import { installmentPlan } from '@/lib/installments'
import { BusinessUnitSwitcher } from './BusinessUnitSwitcher'
import { PayablesPdfModal } from './PayablesPdfModal'
import {
  BankAccountSelect,
  BusinessUnitSelect,
  CategoryFilterOptions,
  CategoryPicker,
  CostCenterSelect,
  PartyCombobox,
  UnitName,
  useBankAccounts,
  useCostCenters,
  PartyStars,
  useParties,
} from './lookups'
import { addDaysISO, atrasoLabel, dueInfo } from './due'
import {
  ACCOUNTS_CONFIG,
  DEFAULT_SUBCATEGORIES,
  RECEIVABLE_SUBCATEGORIES,
  SUBCATEGORY_ON_ACCOUNTS,
  normalizeAccount,
  type AccountRow,
  type AccountsKind,
  type AnyAccountView,
} from './accounts-model'

export { ACCOUNTS_CONFIG, normalizeAccount, type AccountRow, type AccountsKind }
import {
  FINANCE_KEYS,
  PAYMENT_METHODS,
  QueryError,
  TableSkeleton,
  friendlyError,
  sumBy,
  useCategories,
} from './shared'

type StatusFilter = '' | 'aberto' | 'pendente' | 'vencido' | 'hoje' | 'proximos' | 'liquidado'
const STATUS_VALUES = ['aberto', 'pendente', 'vencido', 'hoje', 'proximos']

export function AccountsPage({ kind }: { kind: AccountsKind }) {
  const cfg = ACCOUNTS_CONFIG[kind]
  const toast = useToast()
  const period = usePeriod()
  const [params, setParams] = useSearchParams()
  const bu = useBusinessUnit()
  const today = todayISO()

  // ?status=vencido|hoje|proximos|aberto vindo de atalhos: sem período explícito, mostra todo o histórico
  // (e, para "próximos", até o mês de hoje+7 dias)
  const initialized = useRef(false)
  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    const st = params.get('status')
    if (st && STATUS_VALUES.includes(st) && st !== 'pendente' && !params.get('inicio')) {
      const fim = toMonthKey(parseISODate(addDaysISO(today, 7)) ?? new Date())
      period.setPeriod(st === 'aberto' || st === 'proximos' ? { inicio: ALL_START, fim } : presetPeriod('ALL'))
    }
  }, [params, period, today])

  const rawStatus = params.get('status') ?? ''
  const status: StatusFilter = (
    STATUS_VALUES.includes(rawStatus)
      ? rawStatus
      : rawStatus === cfg.settledStatus || rawStatus === 'liquidado'
        ? 'liquidado'
        : ''
  ) as StatusFilter
  const setStatus = (v: StatusFilter) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (v) next.set('status', v === 'liquidado' ? cfg.settledStatus : v)
        else next.delete('status')
        return next
      },
      { replace: true },
    )

  const [search, setSearch] = useState(() => params.get('busca') ?? '')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [partyFilter, setPartyFilter] = useState('')
  const [subcategoryFilter, setSubcategoryFilter] = useState('')
  const [pdfOpen, setPdfOpen] = useState(false)
  const [costCenterFilter, setCostCenterFilter] = useState(() => params.get('centro') ?? '')

  const unitId = bu.selectedId
  // Contas a Receber: se o período chega ao mês atual, inclui também os lançamentos futuros (o que ainda vai entrar)
  const withFuture = kind === 'receber' && period.fim >= toMonthKey(new Date())
  const rangeEnd = withFuture ? '9999-12-31' : period.end
  const periodLabel = withFuture ? `${period.label} e próximos` : period.label
  const list = useTable<AnyAccountView>(cfg.view, {
    key: [cfg.view, 'list', period.start, rangeEnd, unitId],
    range: { due_date: [period.start, rangeEnd] },
    eq: unitEq(unitId),
    order: [{ column: 'due_date' }, { column: 'description' }],
  })
  const categories = useCategories(cfg.categoryType)
  const clients = useTable<Pick<Client, 'id' | 'name' | 'active'>>('clients', {
    key: ['clients', 'options'],
    select: 'id,name,active',
    order: [{ column: 'name' }],
  })
  const clientName = useMemo(() => new Map((clients.data ?? []).map((c) => [c.id, c.name])), [clients.data])
  const costCenters = useCostCenters()
  const parties = useParties()
  const banks = useBankAccounts()

  const rows = useMemo(() => (list.data ?? []).map((r) => normalizeAccount(kind, r)), [list.data, kind])
  const partyLabel = useCallback(
    (r: AccountRow) => (r.party_id ? parties.byId.get(r.party_id)?.name : null) ?? r.party ?? '',
    [parties.byId],
  )
  const partyOptions = useMemo(
    () =>
      [...new Set(rows.map((r) => (r.party_id ? parties.byId.get(r.party_id)?.name : null) ?? r.party ?? '').filter(Boolean))].sort(
        (a, b) => a.localeCompare(b, 'pt-BR'),
      ),
    [rows, parties.byId],
  )

  const due = useMemo(() => {
    const m = new Map<string, ReturnType<typeof dueInfo>>()
    for (const r of rows) m.set(r.id, dueInfo({ ...r, settled: r.status === cfg.settledStatus }, today))
    return m
  }, [rows, cfg.settledStatus, today])

  // filtros de conteúdo (tudo menos o status): os cards de cima somam só o que passa neles
  const contentFiltered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (
        categoryFilter === '__none'
          ? r.category_id !== null
          : categoryFilter && r.category_id !== categoryFilter && categories.tree.rootOf(r.category_id)?.id !== categoryFilter
      )
        return false
      if (subcategoryFilter === '__none' ? !!r.subcategory : subcategoryFilter && r.subcategory !== subcategoryFilter)
        return false
      if (costCenterFilter === '__none' ? r.cost_center_id !== null : costCenterFilter && r.cost_center_id !== costCenterFilter)
        return false
      if (partyFilter && partyLabel(r) !== partyFilter) return false
      if (q) {
        const hay = [
          r.description,
          partyLabel(r),
          r.party,
          r.category_name,
          r.subcategory,
          r.notes,
          r.client_id ? clientName.get(r.client_id) : '',
          r.cost_center_id ? costCenters.byId.get(r.cost_center_id)?.name : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, categoryFilter, subcategoryFilter, costCenterFilter, partyFilter, search, clientName, costCenters.byId, partyLabel, categories.tree])

  const filtered = useMemo(
    () =>
      contentFiltered.filter((r) => {
        const d = due.get(r.id)!
        const open = r.status === 'pendente' || r.status === 'vencido'
        if (status === 'aberto' && !open) return false
        if (status === 'pendente' && r.status !== 'pendente') return false
        if (status === 'vencido' && r.status !== 'vencido') return false
        if (status === 'hoje' && !(open && d.venceHoje)) return false
        if (status === 'proximos' && !(open && d.proximos7)) return false
        if (status === 'liquidado' && r.status !== cfg.settledStatus) return false
        return true
      }),
    [contentFiltered, due, status, cfg.settledStatus],
  )
  const contentFilterOn = !!(search || categoryFilter || subcategoryFilter || partyFilter || costCenterFilter)
  const subcategoryOptions = useMemo(
    () => [...new Set(rows.map((r) => r.subcategory ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [rows],
  )

  const kpis = useMemo(() => {
    // com filtro de categoria/subcategoria/fornecedor/busca: totais só dos filtrados
    const base = contentFiltered
    const by = (s: AccountRow['status']) => base.filter((r) => r.status === s)
    const settled = by(cfg.settledStatus)
    return {
      total: sumBy(base, (r) => r.amount),
      totalCount: base.length,
      settled: sumBy(settled, (r) => r.settled_amount ?? r.amount),
      settledCount: settled.length,
      pending: sumBy(by('pendente'), (r) => r.amount),
      pendingCount: by('pendente').length,
      overdue: sumBy(by('vencido'), (r) => r.amount),
      overdueCount: by('vencido').length,
    }
  }, [contentFiltered, cfg.settledStatus])

  // ---------- Modais ----------
  const [editing, setEditing] = useState<AccountRow | 'new' | null>(null)
  const [settling, setSettling] = useState<AccountRow | null>(null)
  const [undoing, setUndoing] = useState<AccountRow | null>(null)
  const [deleting, setDeleting] = useState<AccountRow | null>(null)

  const undoMut = useInvalidatingMutation(async (id: string) => {
    return unwrap(
      await supabase
        .from(cfg.table)
        .update({ [cfg.settledDateField]: null, [cfg.settledAmountField]: null })
        .eq('id', id),
    )
  }, FINANCE_KEYS)
  // conta parcelada: excluir uma parcela exclui todas as parcelas do mesmo parcelamento
  const deleteMut = useInvalidatingMutation(async (row: AccountRow) => {
    const q = supabase.from(cfg.table).delete()
    unwrap(await (row.installment_group ? q.eq('installment_group', row.installment_group) : q.eq('id', row.id)))
  }, FINANCE_KEYS)
  const deletingGroup = !!deleting?.installment_group && (deleting.installment_count ?? 0) > 1

  const hasFilters = !!(search || status || categoryFilter || subcategoryFilter || partyFilter || costCenterFilter)
  const filterLabel = [
    categoryFilter === '__none' ? 'Sem categoria' : categoryFilter ? categories.tree.byId.get(categoryFilter)?.name : '',
    subcategoryFilter === '__none' ? 'Sem subcategoria' : subcategoryFilter,
    partyFilter,
    costCenterFilter ? (costCenterFilter === '__none' ? 'Sem centro de custo' : costCenters.byId.get(costCenterFilter)?.name) : '',
    search ? `“${search}”` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const pluralCount = (n: number) => `${n} ${n === 1 ? 'conta' : 'contas'}`
  // unidade específica selecionada: a coluna seria redundante
  const showUnit = bu.hasUnits && !bu.selectedId
  const showCostCenter = kind === 'pagar'
  const colCount = (showUnit ? 9 : 8) - (showCostCenter ? 0 : 1)

  return (
    <div className="space-y-5">
      <BusinessUnitSwitcher />
      <PageHeader
        title={cfg.title}
        subtitle={bu.selected ? `${cfg.subtitle} · ${bu.selected.name}` : bu.isNoUnit ? `${cfg.subtitle} · sem unidade` : cfg.subtitle}
        actions={
          <>
            {kind === 'pagar' && (
              <Button variant="outline" icon={<FileDown size={16} />} onClick={() => setPdfOpen(true)}>
                Baixar PDF
              </Button>
            )}
            <Button icon={<Plus size={16} />} onClick={() => setEditing('new')}>
              {cfg.newLabel}
            </Button>
          </>
        }
      />
      {kind === 'pagar' && (
        <PayablesPdfModal
          open={pdfOpen}
          onClose={() => setPdfOpen(false)}
          defaultStart={period.start}
          defaultEnd={period.end}
          unitFilter={unitEq(unitId)}
          unitName={bu.selected?.name ?? (bu.isNoUnit ? 'sem unidade' : undefined)}
        />
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title={contentFilterOn ? 'Total filtrado' : 'Total do período'}
          value={list.isError ? '—' : kpis.total}
          loading={list.isLoading}
          hint={
            contentFilterOn
              ? `${pluralCount(kpis.totalCount)} · ${filterLabel}`
              : `${pluralCount(kpis.totalCount)} com vencimento em ${periodLabel}`
          }
        />
        <KpiCard
          title={cfg.settledLabel}
          value={list.isError ? '—' : kpis.settled}
          tone="positive"
          loading={list.isLoading}
          hint={pluralCount(kpis.settledCount)}
        />
        <KpiCard title="Pendente" value={list.isError ? '—' : kpis.pending} loading={list.isLoading} hint={pluralCount(kpis.pendingCount)} />
        <KpiCard
          title="Vencido"
          value={list.isError ? '—' : kpis.overdue}
          tone={kpis.overdue > 0 ? 'negative' : 'default'}
          loading={list.isLoading}
          hint={pluralCount(kpis.overdueCount)}
        />
      </div>

      <Card>
        <CardHeader
          title="Lançamentos"
          subtitle={`Vencimento em ${periodLabel}`}
          actions={<PeriodFilter value={period} onChange={period.setPeriod} />}
        />

        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))_auto]">
          <Input
            aria-label="Buscar"
            placeholder={`Buscar por descrição, ${cfg.partyLabel.toLowerCase()}, categoria...`}
            leftIcon={<Search size={16} />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select aria-label="Filtrar por status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            <option value="">Status</option>
            <option value="aberto">Em aberto</option>
            <option value="hoje">Vence hoje</option>
            <option value="proximos">Próximos 7 dias</option>
            <option value="pendente">Pendente</option>
            <option value="vencido">Vencido</option>
            <option value="liquidado">{cfg.settledLabel}</option>
          </Select>
          <Select
            aria-label={`Filtrar por ${cfg.partyLabel.toLowerCase()}`}
            value={partyFilter}
            onChange={(e) => setPartyFilter(e.target.value)}
          >
            <option value="">{kind === 'pagar' ? 'Fornecedores' : 'Clientes'}</option>
            {partyOptions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
            {partyFilter && !partyOptions.includes(partyFilter) && <option value={partyFilter}>{partyFilter}</option>}
          </Select>
          {kind === 'pagar' && (
            <CostCenterSelect
              label={null}
              aria-label="Filtrar por centro de custo"
              value={costCenterFilter}
              allowEmptyLabel="Centros de custo"
              onChange={(id) => setCostCenterFilter(id)}
            />
          )}
          <Select
            aria-label="Filtrar por categoria"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">Categorias</option>
            <CategoryFilterOptions categories={categories.data} />
            <option value="__none">Sem categoria</option>
          </Select>
          <Select
            aria-label="Filtrar por subcategoria"
            value={subcategoryFilter}
            onChange={(e) => setSubcategoryFilter(e.target.value)}
          >
            <option value="">Subcategorias</option>
            {subcategoryOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
            {subcategoryFilter && subcategoryFilter !== '__none' && !subcategoryOptions.includes(subcategoryFilter) && (
              <option value={subcategoryFilter}>{subcategoryFilter}</option>
            )}
            <option value="__none">Sem subcategoria</option>
          </Select>
          {hasFilters && (
            <Button
              variant="ghost"
              icon={<X size={15} />}
              onClick={() => {
                setSearch('')
                setCategoryFilter('')
                setSubcategoryFilter('')
                setPartyFilter('')
                setCostCenterFilter('')
                setStatus('')
              }}
            >
              Limpar
            </Button>
          )}
        </div>

        {list.isLoading ? (
          <TableSkeleton />
        ) : list.isError ? (
          <QueryError error={list.error} onRetry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={`Nenhuma ${cfg.entity} neste período`}
            description="Ajuste o período ou cadastre um novo lançamento."
            action={
              <Button size="sm" icon={<Plus size={15} />} onClick={() => setEditing('new')}>
                {cfg.newLabel}
              </Button>
            }
          />
        ) : (
          <Table aria-label={cfg.title}>
            <THead>
              <tr>
                <TH>Vencimento</TH>
                <TH>Descrição</TH>
                <TH>{cfg.partyLabel}</TH>
                {showUnit && <TH>Unidade</TH>}
                {showCostCenter && <TH>Centro de custo / Obra</TH>}
                <TH>Categoria</TH>
                <TH align="right">Valor</TH>
                <TH align="center">Status</TH>
                <TH align="right" className="relative">
                  <span className="sr-only">Ações</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-3 py-10 text-center text-sm text-muted">
                    Nenhum lançamento corresponde aos filtros.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const settled = r.status === cfg.settledStatus
                  const d = due.get(r.id)!
                  const cc = r.cost_center_id ? costCenters.byId.get(r.cost_center_id) : undefined
                  const linkedParty = r.party_id ? parties.byId.get(r.party_id) : undefined
                  const obra = r.client_id ? clientName.get(r.client_id) : undefined
                  return (
                    <TR
                      key={r.id}
                      data-vence-hoje={d.venceHoje || undefined}
                      className={cn(d.venceHoje && 'bg-yellow/[0.06] shadow-[inset_3px_0_0_#FFC72C]')}
                    >
                      <TD className="whitespace-nowrap tabular-nums">
                        <span className={r.status === 'vencido' ? 'text-negative' : d.venceHoje ? 'font-medium text-yellow' : undefined}>
                          {formatDate(r.due_date)}
                        </span>
                        <span className="block text-[11px] text-muted" title="Competência (DRE)">
                          Comp. {formatDate(r.competence_date)}
                        </span>
                      </TD>
                      <TD className="min-w-[160px]">
                        <p className="font-medium text-fg">{r.description}</p>
                        {r.installment_count && r.installment_count > 1 && (
                          <p className="text-xs text-brand" data-testid="parcela-info">
                            Parcela {r.installment_number}/{r.installment_count}
                          </p>
                        )}
                        {(() => {
                          const bank = r.bank_account_id ? bankLabel(banks.byId.get(r.bank_account_id)) : ''
                          const pay = [r.payment_method, bank].filter(Boolean).join(' · ')
                          if (settled && r.settled_date)
                            return (
                              <p className="text-xs text-muted">
                                {cfg.settledLabel} em {formatDate(r.settled_date)}
                                {pay ? ` · ${pay}` : ''}
                              </p>
                            )
                          return pay ? (
                            <p
                              className={cn('text-xs', isBankDebit(r.payment_method) ? 'text-brand' : 'text-muted')}
                              data-testid="pgto-info"
                            >
                              {pay}
                            </p>
                          ) : null
                        })()}
                      </TD>
                      <TD className="min-w-[120px]">
                        {partyLabel(r) ? (
                          <p className={cn(kind === 'pagar' && 'font-semibold text-white')} title={linkedParty ? 'Cadastro vinculado' : undefined}>
                            {partyLabel(r)}
                          </p>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                        {kind === 'pagar' && <PartyStars partyId={r.party_id} name={partyLabel(r)} />}
                        {kind === 'receber' && obra && <p className="text-xs text-muted">Obra: {obra}</p>}
                      </TD>
                      {showUnit && (
                        <TD>
                          <UnitName id={r.business_unit_id} />
                        </TD>
                      )}
                      {showCostCenter && (
                      <TD className="max-w-[160px]">
                        {cc ? (
                          <span className="inline-flex max-w-full items-center gap-1.5 text-[13px]" title={cc.name}>
                            <span
                              aria-hidden
                              className={cn('h-1.5 w-1.5 shrink-0 rounded-full', cc.kind === 'obra' ? 'bg-yellow' : 'bg-white/60')}
                            />
                            <span className="truncate">{cc.name}</span>
                          </span>
                        ) : obra ? (
                          <span className="text-[13px]">Obra: {obra}</span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </TD>
                      )}
                      <TD className="whitespace-nowrap">
                        {(categories.tree.rootOf(r.category_id)?.name ?? r.category_name) || (
                          <span className="text-muted">Sem categoria</span>
                        )}
                        {r.subcategory && <p className="text-xs text-muted">{r.subcategory}</p>}
                      </TD>
                      <TD numeric className="font-medium">
                        {formatBRL(r.amount)}
                        {settled && r.settled_amount !== null && r.settled_amount !== r.amount && (
                          <p className="text-xs font-normal text-muted">
                            {cfg.settledLabel}: {formatBRL(r.settled_amount)}
                          </p>
                        )}
                      </TD>
                      <TD align="center">
                        <DueStatus status={r.status} venceHoje={d.venceHoje} diasAtraso={d.diasAtraso} />
                      </TD>
                      <TD align="right">
                        <div className="flex items-center justify-end gap-1">
                          {settled ? (
                            <IconButton
                              size="sm"
                              label={cfg.undoLabel}
                              icon={<RotateCcw size={14} />}
                              onClick={() => setUndoing(r)}
                            />
                          ) : (
                            <Button
                              size="sm"
                              variant="light"
                              className="h-8 px-3"
                              icon={<CheckCircle2 size={14} />}
                              onClick={() => setSettling(r)}
                              aria-label={`${cfg.settleVerb}: ${r.description}`}
                            >
                              {cfg.settleVerb}
                            </Button>
                          )}
                          <IconButton
                            size="sm"
                            label="Editar"
                            icon={<Pencil size={14} />}
                            onClick={() => setEditing(r)}
                          />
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
                  )
                })
              )}
            </TBody>
            {filtered.length > 0 && (
              <TFoot>
                <tr>
                  <TD colSpan={colCount - 3} className="text-muted">
                    {pluralCount(filtered.length)}
                    {filtered.length !== rows.length && ` (de ${rows.length})`}
                  </TD>
                  <TD numeric>{formatBRL(sumBy(filtered, (r) => r.amount))}</TD>
                  <TD colSpan={2} className="text-xs font-normal text-muted">
                    <span className="whitespace-nowrap">
                      {cfg.settledLabel}:{' '}
                      <span className="font-semibold text-positive">
                        {formatBRL(
                          sumBy(
                            filtered.filter((r) => r.status === cfg.settledStatus),
                            (r) => r.settled_amount ?? r.amount,
                          ),
                        )}
                      </span>
                    </span>
                    <span className="ml-3 whitespace-nowrap">
                      Em aberto:{' '}
                      <span className="font-semibold text-fg">
                        {formatBRL(
                          sumBy(
                            filtered.filter((r) => r.status !== cfg.settledStatus),
                            (r) => r.amount,
                          ),
                        )}
                      </span>
                    </span>
                  </TD>
                </tr>
              </TFoot>
            )}
          </Table>
        )}
      </Card>

      {editing && (
        <AccountFormModal
          kind={kind}
          row={editing === 'new' ? null : editing}
          categories={categories.data}
          clients={clients.data ?? []}
          partySuggestions={partyOptions}
          subcategorySuggestions={[
            ...new Set([
              ...rows.map((r) => r.subcategory ?? '').filter(Boolean),
              ...DEFAULT_SUBCATEGORIES,
              ...(kind === 'receber' ? RECEIVABLE_SUBCATEGORIES : []),
            ]),
          ]}
          onClose={() => setEditing(null)}
        />
      )}
      {settling && <SettleModal kind={kind} row={settling} onClose={() => setSettling(null)} />}

      <ConfirmDialog
        open={!!undoing}
        tone="primary"
        title={cfg.undoLabel}
        message={
          undoing && (
            <>
              A baixa de <strong className="text-fg">{undoing.description}</strong> (
              {formatBRL(undoing.settled_amount ?? undoing.amount)}) será desfeita e a conta voltará a ficar em
              aberto.
            </>
          )
        }
        confirmLabel="Estornar"
        loading={undoMut.isPending}
        onClose={() => setUndoing(null)}
        onConfirm={async () => {
          if (!undoing) return
          try {
            await undoMut.mutateAsync(undoing.id)
            toast.success(kind === 'pagar' ? 'Pagamento estornado.' : 'Recebimento estornado.')
            setUndoing(null)
          } catch (e) {
            toast.error(friendlyError(e))
          }
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        title={`Excluir ${cfg.entity}`}
        message={
          deleting &&
          (deletingGroup ? (
            <>
              <strong className="text-fg">{deleting.description}</strong> é a parcela {deleting.installment_number}/
              {deleting.installment_count}. Serão excluídas{' '}
              <strong className="text-fg">todas as {deleting.installment_count} parcelas</strong> deste recebimento
              (inclusive as já recebidas). Esta ação não pode ser desfeita.
            </>
          ) : (
            <>
              Deseja excluir <strong className="text-fg">{deleting.description}</strong> ({formatBRL(deleting.amount)})?
              Esta ação não pode ser desfeita.
            </>
          ))
        }
        confirmLabel={deletingGroup ? `Excluir ${deleting?.installment_count} parcelas` : 'Excluir'}
        loading={deleteMut.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return
          try {
            await deleteMut.mutateAsync(deleting)
            toast.success(deletingGroup ? `${deleting.installment_count} parcelas excluídas.` : 'Lançamento excluído.')
            setDeleting(null)
          } catch (e) {
            toast.error(friendlyError(e))
          }
        }}
      />
    </div>
  )
}

/** Status com destaque "Vence hoje" e atraso "há N dias" (CONTRATO_V2 §7/§8). */
export function DueStatus({ status, venceHoje, diasAtraso }: { status: string; venceHoje: boolean; diasAtraso: number }) {
  if (venceHoje)
    return (
      <Badge variant="warning" icon={<AlertCircle size={12} />} className="bg-yellow text-ink">
        Vence hoje
      </Badge>
    )
  if (status === 'vencido')
    return (
      <span className="inline-flex flex-col items-center gap-0.5">
        <StatusBadge status="vencido" />
        {diasAtraso > 0 && <span className="whitespace-nowrap text-[11px] font-medium text-negative">{atrasoLabel(diasAtraso)}</span>}
      </span>
    )
  return <StatusBadge status={status} />
}

/** Banco do pagamento/recebimento: rótulo, obrigatoriedade e mensagem conforme a forma escolhida. */
function useBankField(kind: AccountsKind, method: string) {
  const banks = useBankAccounts()
  const hasBanks = banks.all.some((a) => a.active)
  const debit = isBankDebit(method)
  const required = needsBank(method) && hasBanks
  const label = !method
    ? 'Conta bancária'
    : debit
      ? kind === 'pagar'
        ? 'Banco debitado'
        : 'Banco creditado'
      : kind === 'pagar'
        ? 'Banco do pagamento'
        : 'Banco do recebimento'
  const message = debit
    ? 'Selecione o banco debitado.'
    : kind === 'pagar'
      ? 'Selecione o banco do pagamento.'
      : 'Selecione o banco do recebimento.'
  const hint = needsBank(method)
    ? hasBanks
      ? 'Conta de onde o valor saiu/entrou. Cadastre novas contas em Cadastros → Bancos.'
      : 'Nenhum banco cadastrado — cadastre em Cadastros → Bancos.'
    : undefined
  return { required, label, message, hint }
}

// ---------------------------------------------------------------------------
// Modal de criação/edição
// ---------------------------------------------------------------------------

interface FormState {
  description: string
  party: string
  party_id: string | null
  client_id: string
  category_id: string
  subcategory: string
  amount: number | null
  competence_date: string
  due_date: string
  payment_method: string
  notes: string
  business_unit_id: string
  cost_center_id: string
  bank_account_id: string
}

type FormErrors = Partial<Record<keyof FormState | 'installments', string>>


const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function AccountFormModal({
  kind,
  row,
  categories,
  clients,
  subcategorySuggestions = DEFAULT_SUBCATEGORIES,
  partySuggestions = [],
  initial,
  onClose,
  onSaved,
}: {
  kind: AccountsKind
  row: AccountRow | null
  categories: Category[]
  clients: Pick<Client, 'id' | 'name' | 'active'>[]
  subcategorySuggestions?: string[]
  /** nomes já usados (Contas a Receber: clientes das obras e clientes anteriores) */
  partySuggestions?: string[]
  /** valores iniciais para um novo lançamento (ex.: criado a partir de uma linha do extrato) */
  initial?: Partial<FormState> & { settled_date?: string; settled_amount?: number }
  onClose: () => void
  /** chamado com o id do registro salvo */
  onSaved?: (id: string) => void | Promise<void>
}) {
  const cfg = ACCOUNTS_CONFIG[kind]
  const toast = useToast()
  const bu = useBusinessUnit()
  const [form, setForm] = useState<FormState>(() => ({
    description: row?.description ?? initial?.description ?? '',
    party: row?.party ?? initial?.party ?? '',
    party_id: row?.party_id ?? initial?.party_id ?? null,
    client_id: row?.client_id ?? initial?.client_id ?? '',
    category_id: row?.category_id ?? initial?.category_id ?? '',
    subcategory: row?.subcategory ?? initial?.subcategory ?? '',
    amount: row?.amount ?? initial?.amount ?? null,
    competence_date: row?.competence_date ?? initial?.competence_date ?? todayISO(),
    due_date: row?.due_date ?? initial?.due_date ?? '',
    payment_method: row?.payment_method ?? initial?.payment_method ?? '',
    notes: row?.notes ?? initial?.notes ?? '',
    business_unit_id: row ? (row.business_unit_id ?? '') : (initial?.business_unit_id ?? formUnitDefault(bu.selectedId)),
    cost_center_id: row?.cost_center_id ?? initial?.cost_center_id ?? '',
    bank_account_id: row?.bank_account_id ?? initial?.bank_account_id ?? '',
  }))
  const [errors, setErrors] = useState<FormErrors>({})
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }
  const unitRequired = bu.hasUnits
  const hasSubcategory = SUBCATEGORY_ON_ACCOUNTS
  const bankField = useBankField(kind, form.payment_method)
  // parcelas: só em nova conta a receber (não vinda do extrato)
  const allowInstallments = kind === 'receber' && !row && !initial?.settled_date
  const [installments, setInstallments] = useState('1')
  const nInst = allowInstallments ? Math.trunc(Number(installments)) : 1
  // datas das parcelas: sugeridas mês a mês a partir do 1º vencimento, mas o usuário escolhe cada uma
  const [dueOverrides, setDueOverrides] = useState<Record<number, string>>({})
  const plan = useMemo(
    () =>
      nInst > 1 && form.amount && form.amount > 0 && DATE_RE.test(form.due_date)
        ? installmentPlan(form.amount, nInst, form.due_date).map((p, i) =>
            i > 0 && dueOverrides[i] !== undefined ? { ...p, due_date: dueOverrides[i] } : p,
          )
        : [],
    [nInst, form.amount, form.due_date, dueOverrides],
  )
  // Contas a Receber: o cliente vem das obras/clientes já lançados (não de fornecedores/prestadores)
  const customerSuggestions = useMemo(
    () =>
      kind === 'receber'
        ? [...new Set([...clients.filter((c) => c.active).map((c) => c.name), ...partySuggestions])].sort((a, b) =>
            a.localeCompare(b, 'pt-BR'),
          )
        : undefined,
    [kind, clients, partySuggestions],
  )

  const companyId = useActiveCompanyId()
  const mut = useInvalidatingMutation(async (payload: Record<string, unknown>) => {
    if (row) {
      unwrap(await supabase.from(cfg.table).update(payload).eq('id', row.id))
      return row.id
    }
    // company_id explícito: o admin não tem empresa no perfil (default current_company_id() = null)
    if (!companyId) throw new Error('Nenhuma empresa selecionada.')
    const created = unwrap<{ id: string }>(
      await supabase.from(cfg.table).insert({ ...payload, company_id: companyId }).select('id').single(),
    )
    return created.id
  }, FINANCE_KEYS)

  // parcelas: N contas com a mesma competência (DRE = total no mês) e vencimentos mensais (fluxo de caixa)
  const instMut = useInvalidatingMutation(async (payload: Record<string, unknown>) => {
    if (!companyId) throw new Error('Nenhuma empresa selecionada.')
    const group = crypto.randomUUID()
    const base = String(payload.description)
    const rowsToInsert = plan.map((p, i) => ({
      ...payload,
      company_id: companyId,
      description: `${base} (${i + 1}/${plan.length})`,
      amount: p.amount,
      due_date: p.due_date,
      installment_group: group,
      installment_number: i + 1,
      installment_count: plan.length,
    }))
    unwrap(await supabase.from(cfg.table).insert(rowsToInsert))
  }, FINANCE_KEYS)

  function validate(): FormErrors {
    const e: FormErrors = {}
    if (!form.description.trim()) e.description = 'Informe a descrição.'
    else if (form.description.trim().length > 200) e.description = 'Máximo de 200 caracteres.'
    if (form.amount === null || !(form.amount > 0)) e.amount = 'O valor deve ser maior que zero.'
    else if (form.amount > 999_999_999_999) e.amount = 'Valor muito alto.'
    if (!DATE_RE.test(form.competence_date)) e.competence_date = 'Informe a data de competência.'
    if (!DATE_RE.test(form.due_date)) e.due_date = 'Informe a data de vencimento.'
    if (allowInstallments && !(Number.isInteger(Number(installments)) && nInst >= 1 && nInst <= 120))
      e.installments = 'Informe de 1 a 120 parcelas.'
    if (plan.some((p) => !DATE_RE.test(p.due_date))) e.installments = 'Informe a data de vencimento de todas as parcelas.'
    if (unitRequired && !form.business_unit_id) e.business_unit_id = 'Selecione a unidade.'
    if (bankField.required && !form.bank_account_id) e.bank_account_id = bankField.message
    return e
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    const e = validate()
    setErrors(e)
    if (Object.keys(e).length) return
    const payload: Record<string, unknown> = {
      description: form.description.trim(),
      [cfg.partyField]: form.party.trim() || null,
      party_id: form.party_id || null,
      category_id: form.category_id || null,
      amount: form.amount,
      competence_date: form.competence_date,
      due_date: form.due_date,
      payment_method: form.payment_method || null,
      notes: form.notes.trim() || null,
      business_unit_id: form.business_unit_id || null,
      bank_account_id: form.bank_account_id || null,
    }
    // Contas a Receber não usa centro de custo (mantém o que já existia em lançamentos antigos)
    if (kind === 'pagar') payload.cost_center_id = form.cost_center_id || null
    // subcategoria: coluna opcional (só existe se o banco tiver a coluna)
    if (hasSubcategory) payload.subcategory = form.subcategory.trim() || null
    if (cfg.withClient) payload.client_id = form.client_id || null
    if (!row && initial?.settled_date) {
      payload[cfg.settledDateField] = initial.settled_date
      payload[cfg.settledAmountField] = initial.settled_amount ?? form.amount
    }
    try {
      if (plan.length > 1) {
        await instMut.mutateAsync(payload)
        toast.success(`${plan.length} parcelas criadas.`)
        onClose()
        return
      }
      const id = await mut.mutateAsync(payload)
      await onSaved?.(id)
      toast.success(row ? 'Lançamento atualizado.' : 'Lançamento criado.')
      onClose()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const methods = PAYMENT_METHODS as readonly string[]
  const formId = `account-form-${kind}`

  return (
    <Modal
      open
      onClose={mut.isPending || instMut.isPending ? () => {} : onClose}
      title={row ? `Editar ${cfg.entity}` : cfg.newLabel}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={mut.isPending || instMut.isPending}>
            {row ? 'Salvar alterações' : 'Cadastrar'}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Descrição"
          required
          autoFocus
          containerClassName="sm:col-span-2"
          value={form.description}
          maxLength={200}
          error={errors.description}
          onChange={(e) => set('description', e.target.value)}
        />
        <PartyCombobox
          label={cfg.partyLabel}
          text={form.party}
          partyId={form.party_id}
          onChange={({ text, partyId }) => setForm((f) => ({ ...f, party: text, party_id: partyId }))}
          placeholder={kind === 'pagar' ? 'Ex.: Loja de materiais' : 'Ex.: Nome do cliente'}
          types={kind === 'receber' ? [] : undefined}
          freeSuggestions={customerSuggestions}
          freeTag={(n) => (clients.some((c) => c.name === n) ? 'cliente' : 'já usado')}
        />
        <BusinessUnitSelect
          value={form.business_unit_id}
          required={unitRequired}
          error={errors.business_unit_id}
          onChange={(id) => set('business_unit_id', id)}
        />
        <CategoryPicker
          categories={categories}
          flat={kind === 'receber'}
          value={form.category_id}
          onChange={(id) => set('category_id', id)}
          freeSubcategory={
            hasSubcategory
              ? {
                  value: form.subcategory,
                  onChange: (v) => set('subcategory', v),
                  suggestions:
                    kind === 'receber'
                      ? [...new Set([...subcategorySuggestions, ...RECEIVABLE_SUBCATEGORIES])]
                      : subcategorySuggestions,
                }
              : undefined
          }
        />
        {kind === 'pagar' && (
          <CostCenterSelect
            value={form.cost_center_id}
            hint="Obras: custo da empresa alocado na obra (não abate o caixa da obra)."
            onChange={(id, cc) => {
              set('cost_center_id', id)
              if (cc?.business_unit_id && !form.business_unit_id) set('business_unit_id', cc.business_unit_id)
            }}
          />
        )}
        {cfg.withClient && (
          <Select
            label="Vincular a cliente / obra"
            value={form.client_id}
            hint="Opcional: associa o recebimento a uma obra cadastrada."
            onChange={(e) => {
              const id = e.target.value
              set('client_id', id)
              const c = clients.find((x) => x.id === id)
              if (c && !form.party.trim()) set('party', c.name)
            }}
            placeholder="Nenhum"
            options={clients
              .filter((c) => c.active || c.id === form.client_id)
              .map((c) => ({ value: c.id, label: c.active ? c.name : `${c.name} (inativo)` }))}
          />
        )}
        <CurrencyInput
          label={nInst > 1 ? 'Valor total' : 'Valor'}
          required
          value={form.amount}
          error={errors.amount}
          onValueChange={(v) => set('amount', v)}
        />
        {allowInstallments && (
          <Input
            type="number"
            label="Parcelas"
            min={1}
            max={120}
            step={1}
            value={installments}
            error={errors.installments}
            hint="O valor total entra na DRE no mês da competência; cada parcela entra no fluxo de caixa."
            onChange={(e) => {
              setInstallments(e.target.value)
              setDueOverrides({})
              setErrors((x) => ({ ...x, installments: undefined }))
            }}
          />
        )}
        <Input
          type="date"
          label={nInst > 1 ? '1º vencimento' : 'Vencimento'}
          required
          value={form.due_date}
          error={errors.due_date}
          onChange={(e) => set('due_date', e.target.value)}
        />
        <Input
          type="date"
          label="Competência"
          required
          value={form.competence_date}
          error={errors.competence_date}
          hint="Data do fato gerador (usada na DRE)."
          onChange={(e) => set('competence_date', e.target.value)}
        />
        <Select
          label="Forma de pagamento"
          value={form.payment_method}
          onChange={(e) => set('payment_method', e.target.value)}
          placeholder="Não informada"
        >
          {methods.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
          {form.payment_method && !methods.includes(form.payment_method) && (
            <option value={form.payment_method}>{form.payment_method}</option>
          )}
        </Select>
        <BankAccountSelect
          label={bankField.label}
          required={bankField.required}
          error={errors.bank_account_id}
          hint={bankField.hint}
          value={form.bank_account_id}
          onChange={(id) => set('bank_account_id', id)}
        />
        {plan.length > 1 && (
          <div className="rounded-sub bg-subtle px-4 py-3 sm:col-span-2" aria-label="Parcelas" role="group">
            <p className="mb-2 text-sm text-muted">
              {plan.length}× · competência {formatDate(form.competence_date)} (DRE: {formatBRL(form.amount ?? 0)})
            </p>
            <p className="mb-2 text-xs text-muted">
              A 1ª parcela vence no 1º vencimento acima. Escolha a data das demais (sugestão: uma por mês).
            </p>
            <ul className="grid grid-cols-1 gap-x-6 gap-y-2 text-[13px] tabular-nums sm:grid-cols-2" data-testid="plano-parcelas">
              {plan.slice(1).map((p, j) => {
                const i = j + 1
                return (
                <li key={i} className="flex items-center justify-between gap-3">
                  <span className="w-12 shrink-0 text-muted">
                    {i + 1}/{plan.length}
                  </span>
                  <input
                    type="date"
                    aria-label={`Vencimento da parcela ${i + 1}`}
                    value={p.due_date}
                    onChange={(e) => {
                      const v = e.target.value
                      setDueOverrides((o) => ({ ...o, [i]: v }))
                      setErrors((x) => ({ ...x, installments: undefined }))
                    }}
                    className="h-9 min-w-0 flex-1 rounded-field border border-edge bg-card px-3 text-[13px] text-fg focus:border-brand focus:outline-none [color-scheme:dark]"
                  />
                  <span className="shrink-0">{formatBRL(p.amount)}</span>
                </li>
                )
              })}
            </ul>
          </div>
        )}
        <Textarea
          label="Observações"
          containerClassName="sm:col-span-2"
          value={form.notes}
          maxLength={1000}
          onChange={(e) => set('notes', e.target.value)}
        />
        {!row && initial?.settled_date && (
          <p className="text-xs text-muted sm:col-span-2">
            Será registrada como {cfg.settledLabel.toLowerCase()} em {formatDate(initial.settled_date)}.
          </p>
        )}
        {row && row.status === cfg.settledStatus && (
          <p className="text-xs text-muted sm:col-span-2">
            Esta conta já está {cfg.settledLabel.toLowerCase()} em {formatDate(row.settled_date)}. Para alterar a
            baixa, use “{cfg.undoLabel}”.
          </p>
        )}
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Modal de baixa (pagar/receber)
// ---------------------------------------------------------------------------

export function SettleModal({ kind, row, onClose }: { kind: AccountsKind; row: AccountRow; onClose: () => void }) {
  const cfg = ACCOUNTS_CONFIG[kind]
  const toast = useToast()
  const [date, setDate] = useState(todayISO())
  const [amount, setAmount] = useState<number | null>(row.amount)
  const [method, setMethod] = useState(row.payment_method ?? '')
  const [bankAccountId, setBankAccountId] = useState(row.bank_account_id ?? '')
  const [errors, setErrors] = useState<{ date?: string; amount?: string; bank?: string }>({})
  const bankField = useBankField(kind, method)

  const mut = useInvalidatingMutation(async () => {
    return unwrap(
      await supabase
        .from(cfg.table)
        .update({
          [cfg.settledDateField]: date,
          [cfg.settledAmountField]: amount,
          payment_method: method || null,
          // só envia a conta quando escolhida (compatível com bancos sem a coluna V2)
          ...(bankAccountId ? { bank_account_id: bankAccountId } : {}),
        })
        .eq('id', row.id),
    )
  }, FINANCE_KEYS)

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    const e: typeof errors = {}
    if (!DATE_RE.test(date)) e.date = 'Informe a data.'
    else if (date > todayISO()) e.date = 'A data não pode ser futura.'
    if (amount === null || !(amount > 0)) e.amount = 'O valor deve ser maior que zero.'
    if (bankField.required && !bankAccountId) e.bank = bankField.message
    setErrors(e)
    if (Object.keys(e).length) return
    try {
      await mut.mutateAsync()
      toast.success(kind === 'pagar' ? 'Pagamento registrado.' : 'Recebimento registrado.')
      onClose()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const formId = `settle-form-${kind}`
  const diff = amount !== null ? Math.round((amount - row.amount) * 100) / 100 : 0

  return (
    <Modal
      open
      size="sm"
      onClose={mut.isPending ? () => {} : onClose}
      title={cfg.settleTitle}
      description={row.description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={mut.isPending} icon={<CheckCircle2 size={16} />}>
            Confirmar
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-center justify-between rounded-sub bg-subtle px-4 py-3 text-sm">
          <span className="text-muted">
            Vencimento <span className="text-fg">{formatDate(row.due_date)}</span>
          </span>
          <span className="font-semibold tabular-nums">{formatBRL(row.amount)}</span>
        </div>
        <Input
          type="date"
          label={cfg.settledDateLabel}
          required
          value={date}
          max={todayISO()}
          error={errors.date}
          onChange={(e) => {
            setDate(e.target.value)
            setErrors((x) => ({ ...x, date: undefined }))
          }}
        />
        <CurrencyInput
          label={cfg.settledAmountLabel}
          required
          value={amount}
          error={errors.amount}
          hint={
            diff !== 0 ? (
              <Badge variant={diff > 0 ? 'warning' : 'info'}>
                {diff > 0 ? 'Acréscimo' : 'Desconto'} de {formatBRL(Math.abs(diff))}
              </Badge>
            ) : undefined
          }
          onValueChange={(v) => {
            setAmount(v)
            setErrors((x) => ({ ...x, amount: undefined }))
          }}
        />
        <Select
          label="Forma de pagamento"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          placeholder="Não informada"
          options={[...PAYMENT_METHODS, ...(method && !(PAYMENT_METHODS as readonly string[]).includes(method) ? [method] : [])].map(
            (m) => ({ value: m, label: m }),
          )}
        />
        <BankAccountSelect
          label={method ? bankField.label : kind === 'pagar' ? 'Conta de saída' : 'Conta de entrada'}
          required={bankField.required}
          hint={bankField.hint}
          error={errors.bank}
          value={bankAccountId}
          onChange={(id) => {
            setBankAccountId(id)
            setErrors((x) => ({ ...x, bank: undefined }))
          }}
        />
      </form>
    </Modal>
  )
}
