import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react'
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
  useToast,
} from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { presetPeriod, usePeriod } from '@/hooks/usePeriod'
import { unwrap, useActiveCompanyId, useInvalidatingMutation, useTable } from '@/hooks/useSupabaseQuery'
import type { AccountPayableView, AccountReceivableView, Client } from '@/lib/types'
import {
  FINANCE_KEYS,
  PAYMENT_METHODS,
  QueryError,
  TableSkeleton,
  friendlyError,
  num,
  sumBy,
  useCategories,
} from './shared'

export type AccountsKind = 'pagar' | 'receber'

interface KindConfig {
  table: 'accounts_payable' | 'accounts_receivable'
  view: 'accounts_payable_view' | 'accounts_receivable_view'
  partyField: 'supplier' | 'customer'
  settledDateField: 'paid_date' | 'received_date'
  settledAmountField: 'paid_amount' | 'received_amount'
  settledStatus: 'pago' | 'recebido'
  categoryType: 'despesa' | 'receita'
  title: string
  subtitle: string
  partyLabel: string
  entity: string
  newLabel: string
  settleVerb: string
  settleTitle: string
  settledLabel: string
  settledDateLabel: string
  settledAmountLabel: string
  undoLabel: string
  withClient: boolean
}

const CONFIG: Record<AccountsKind, KindConfig> = {
  pagar: {
    table: 'accounts_payable',
    view: 'accounts_payable_view',
    partyField: 'supplier',
    settledDateField: 'paid_date',
    settledAmountField: 'paid_amount',
    settledStatus: 'pago',
    categoryType: 'despesa',
    title: 'Contas a Pagar',
    subtitle: 'Controle de despesas, vencimentos e pagamentos',
    partyLabel: 'Fornecedor',
    entity: 'conta a pagar',
    newLabel: 'Nova conta a pagar',
    settleVerb: 'Pagar',
    settleTitle: 'Baixar pagamento',
    settledLabel: 'Pago',
    settledDateLabel: 'Data do pagamento',
    settledAmountLabel: 'Valor pago',
    undoLabel: 'Estornar pagamento',
    withClient: false,
  },
  receber: {
    table: 'accounts_receivable',
    view: 'accounts_receivable_view',
    partyField: 'customer',
    settledDateField: 'received_date',
    settledAmountField: 'received_amount',
    settledStatus: 'recebido',
    categoryType: 'receita',
    title: 'Contas a Receber',
    subtitle: 'Controle de receitas, vencimentos e recebimentos',
    partyLabel: 'Cliente',
    entity: 'conta a receber',
    newLabel: 'Nova conta a receber',
    settleVerb: 'Receber',
    settleTitle: 'Registrar recebimento',
    settledLabel: 'Recebido',
    settledDateLabel: 'Data do recebimento',
    settledAmountLabel: 'Valor recebido',
    undoLabel: 'Estornar recebimento',
    withClient: true,
  },
}

/** Linha normalizada (pagar/receber). */
interface AccountRow {
  id: string
  description: string
  party: string | null
  client_id: string | null
  category_id: string | null
  category_name: string | null
  amount: number
  competence_date: string
  due_date: string
  settled_date: string | null
  settled_amount: number | null
  payment_method: string | null
  notes: string | null
  status: 'pago' | 'recebido' | 'pendente' | 'vencido'
}

function normalize(kind: AccountsKind, r: AccountPayableView | AccountReceivableView): AccountRow {
  if (kind === 'pagar') {
    const p = r as AccountPayableView
    return {
      id: p.id,
      description: p.description,
      party: p.supplier,
      client_id: null,
      category_id: p.category_id,
      category_name: p.category_name,
      amount: num(p.amount),
      competence_date: p.competence_date,
      due_date: p.due_date,
      settled_date: p.paid_date,
      settled_amount: p.paid_amount === null ? null : num(p.paid_amount),
      payment_method: p.payment_method,
      notes: p.notes,
      status: p.status,
    }
  }
  const c = r as AccountReceivableView
  return {
    id: c.id,
    description: c.description,
    party: c.customer,
    client_id: c.client_id,
    category_id: c.category_id,
    category_name: c.category_name,
    amount: num(c.amount),
    competence_date: c.competence_date,
    due_date: c.due_date,
    settled_date: c.received_date,
    settled_amount: c.received_amount === null ? null : num(c.received_amount),
    payment_method: c.payment_method,
    notes: c.notes,
    status: c.status,
  }
}

type StatusFilter = '' | 'aberto' | 'pendente' | 'vencido' | 'liquidado'

export function AccountsPage({ kind }: { kind: AccountsKind }) {
  const cfg = CONFIG[kind]
  const toast = useToast()
  const period = usePeriod()
  const [params, setParams] = useSearchParams()

  // ?status=vencido vindo de atalhos: sem período explícito, mostra todo o histórico
  const initialized = useRef(false)
  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    const st = params.get('status')
    if (st && (st === 'vencido' || st === 'aberto') && !params.get('inicio')) period.setPeriod(presetPeriod('ALL'))
  }, [params, period])

  const rawStatus = params.get('status') ?? ''
  const status: StatusFilter = (
    ['aberto', 'pendente', 'vencido'].includes(rawStatus)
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

  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')

  const list = useTable<AccountPayableView | AccountReceivableView>(cfg.view, {
    key: [cfg.view, 'list', period.start, period.end],
    range: { due_date: [period.start, period.end] },
    order: [{ column: 'due_date' }, { column: 'description' }],
  })
  const categories = useCategories(cfg.categoryType)
  const clients = useTable<Pick<Client, 'id' | 'name' | 'active'>>('clients', {
    key: ['clients', 'options'],
    select: 'id,name,active',
    order: [{ column: 'name' }],
    enabled: cfg.withClient,
  })
  const clientName = useMemo(() => new Map((clients.data ?? []).map((c) => [c.id, c.name])), [clients.data])

  const rows = useMemo(() => (list.data ?? []).map((r) => normalize(kind, r)), [list.data, kind])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (status === 'aberto' && r.status !== 'pendente' && r.status !== 'vencido') return false
      if (status === 'pendente' && r.status !== 'pendente') return false
      if (status === 'vencido' && r.status !== 'vencido') return false
      if (status === 'liquidado' && r.status !== cfg.settledStatus) return false
      if (categoryFilter === '__none' ? r.category_id !== null : categoryFilter && r.category_id !== categoryFilter)
        return false
      if (q) {
        const hay = [r.description, r.party, r.category_name, r.notes, r.client_id ? clientName.get(r.client_id) : '']
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, status, categoryFilter, search, cfg.settledStatus, clientName])

  const kpis = useMemo(() => {
    const by = (s: AccountRow['status']) => rows.filter((r) => r.status === s)
    const settled = by(cfg.settledStatus)
    return {
      total: sumBy(rows, (r) => r.amount),
      totalCount: rows.length,
      settled: sumBy(settled, (r) => r.settled_amount ?? r.amount),
      settledCount: settled.length,
      pending: sumBy(by('pendente'), (r) => r.amount),
      pendingCount: by('pendente').length,
      overdue: sumBy(by('vencido'), (r) => r.amount),
      overdueCount: by('vencido').length,
    }
  }, [rows, cfg.settledStatus])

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
  const deleteMut = useInvalidatingMutation(
    async (id: string) => unwrap(await supabase.from(cfg.table).delete().eq('id', id)),
    FINANCE_KEYS,
  )

  const hasFilters = !!(search || status || categoryFilter)
  const pluralCount = (n: number) => `${n} ${n === 1 ? 'conta' : 'contas'}`
  const colCount = 8

  return (
    <div className="space-y-5">
      <PageHeader
        title={cfg.title}
        subtitle={cfg.subtitle}
        actions={
          <Button icon={<Plus size={16} />} onClick={() => setEditing('new')}>
            {cfg.newLabel}
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Total do período"
          value={list.isError ? '—' : kpis.total}
          loading={list.isLoading}
          hint={`${pluralCount(kpis.totalCount)} com vencimento em ${period.label}`}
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
          subtitle={`Vencimento em ${period.label}`}
          actions={<PeriodFilter value={period} onChange={period.setPeriod} />}
        />

        <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Input
            aria-label="Buscar"
            placeholder={`Buscar por descrição, ${cfg.partyLabel.toLowerCase()}, categoria...`}
            leftIcon={<Search size={16} />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select aria-label="Filtrar por status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            <option value="">Todos os status</option>
            <option value="aberto">Em aberto</option>
            <option value="pendente">Pendente</option>
            <option value="vencido">Vencido</option>
            <option value="liquidado">{cfg.settledLabel}</option>
          </Select>
          <Select
            aria-label="Filtrar por categoria"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">Todas as categorias</option>
            {categories.data.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="__none">Sem categoria</option>
          </Select>
          {hasFilters && (
            <Button
              variant="ghost"
              icon={<X size={15} />}
              onClick={() => {
                setSearch('')
                setCategoryFilter('')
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
                <TH>Categoria</TH>
                <TH>Competência</TH>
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
                  return (
                    <TR key={r.id}>
                      <TD className="whitespace-nowrap tabular-nums">
                        <span className={r.status === 'vencido' ? 'text-negative' : undefined}>
                          {formatDate(r.due_date)}
                        </span>
                      </TD>
                      <TD className="min-w-[180px]">
                        <p className="font-medium text-fg">{r.description}</p>
                        {settled && r.settled_date && (
                          <p className="text-xs text-muted">
                            {cfg.settledLabel} em {formatDate(r.settled_date)}
                            {r.payment_method ? ` · ${r.payment_method}` : ''}
                          </p>
                        )}
                      </TD>
                      <TD className="min-w-[140px]">
                        <p>{r.party || <span className="text-muted">—</span>}</p>
                        {r.client_id && clientName.get(r.client_id) && (
                          <p className="text-xs text-muted">Obra: {clientName.get(r.client_id)}</p>
                        )}
                      </TD>
                      <TD className="whitespace-nowrap">
                        {r.category_name ?? <span className="text-muted">Sem categoria</span>}
                      </TD>
                      <TD className="whitespace-nowrap tabular-nums text-muted">{formatDate(r.competence_date)}</TD>
                      <TD numeric className="font-medium">
                        {formatBRL(r.amount)}
                        {settled && r.settled_amount !== null && r.settled_amount !== r.amount && (
                          <p className="text-xs font-normal text-muted">
                            {cfg.settledLabel}: {formatBRL(r.settled_amount)}
                          </p>
                        )}
                      </TD>
                      <TD align="center">
                        <StatusBadge status={r.status} />
                      </TD>
                      <TD align="right">
                        <div className="flex items-center justify-end gap-1.5">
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
                  <TD colSpan={5} className="text-muted">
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
          deleting && (
            <>
              Deseja excluir <strong className="text-fg">{deleting.description}</strong> ({formatBRL(deleting.amount)})?
              Esta ação não pode ser desfeita.
            </>
          )
        }
        confirmLabel="Excluir"
        loading={deleteMut.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return
          try {
            await deleteMut.mutateAsync(deleting.id)
            toast.success('Lançamento excluído.')
            setDeleting(null)
          } catch (e) {
            toast.error(friendlyError(e))
          }
        }}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Modal de criação/edição
// ---------------------------------------------------------------------------

interface FormState {
  description: string
  party: string
  client_id: string
  category_id: string
  amount: number | null
  competence_date: string
  due_date: string
  payment_method: string
  notes: string
}

type FormErrors = Partial<Record<keyof FormState, string>>

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function AccountFormModal({
  kind,
  row,
  categories,
  clients,
  onClose,
}: {
  kind: AccountsKind
  row: AccountRow | null
  categories: { id: string; name: string }[]
  clients: Pick<Client, 'id' | 'name' | 'active'>[]
  onClose: () => void
}) {
  const cfg = CONFIG[kind]
  const toast = useToast()
  const [form, setForm] = useState<FormState>(() => ({
    description: row?.description ?? '',
    party: row?.party ?? '',
    client_id: row?.client_id ?? '',
    category_id: row?.category_id ?? '',
    amount: row?.amount ?? null,
    competence_date: row?.competence_date ?? todayISO(),
    due_date: row?.due_date ?? '',
    payment_method: row?.payment_method ?? '',
    notes: row?.notes ?? '',
  }))
  const [errors, setErrors] = useState<FormErrors>({})
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  const companyId = useActiveCompanyId()
  const mut = useInvalidatingMutation(async (payload: Record<string, unknown>) => {
    if (row) return unwrap(await supabase.from(cfg.table).update(payload).eq('id', row.id))
    // company_id explícito: o admin não tem empresa no perfil (default current_company_id() = null)
    if (!companyId) throw new Error('Nenhuma empresa selecionada.')
    return unwrap(await supabase.from(cfg.table).insert({ ...payload, company_id: companyId }))
  }, FINANCE_KEYS)

  function validate(): FormErrors {
    const e: FormErrors = {}
    if (!form.description.trim()) e.description = 'Informe a descrição.'
    else if (form.description.trim().length > 200) e.description = 'Máximo de 200 caracteres.'
    if (form.amount === null || !(form.amount > 0)) e.amount = 'O valor deve ser maior que zero.'
    else if (form.amount > 999_999_999_999) e.amount = 'Valor muito alto.'
    if (!DATE_RE.test(form.competence_date)) e.competence_date = 'Informe a data de competência.'
    if (!DATE_RE.test(form.due_date)) e.due_date = 'Informe a data de vencimento.'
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
      category_id: form.category_id || null,
      amount: form.amount,
      competence_date: form.competence_date,
      due_date: form.due_date,
      payment_method: form.payment_method || null,
      notes: form.notes.trim() || null,
    }
    if (cfg.withClient) payload.client_id = form.client_id || null
    try {
      await mut.mutateAsync(payload)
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
      onClose={mut.isPending ? () => {} : onClose}
      title={row ? `Editar ${cfg.entity}` : cfg.newLabel}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={mut.isPending}>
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
        <Input
          label={cfg.partyLabel}
          value={form.party}
          onChange={(e) => set('party', e.target.value)}
          placeholder={kind === 'pagar' ? 'Ex.: Loja de materiais' : 'Ex.: Nome do cliente'}
        />
        <Select
          label="Categoria"
          value={form.category_id}
          onChange={(e) => set('category_id', e.target.value)}
          placeholder="Sem categoria"
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
        />
        {cfg.withClient && (
          <Select
            label="Vincular a cliente / obra"
            containerClassName="sm:col-span-2"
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
          label="Valor"
          required
          value={form.amount}
          error={errors.amount}
          onValueChange={(v) => set('amount', v)}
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
        <Input
          type="date"
          label="Competência"
          required
          value={form.competence_date}
          error={errors.competence_date}
          hint="Data do fato gerador (usada na DRE)."
          onChange={(e) => set('competence_date', e.target.value)}
        />
        <Input
          type="date"
          label="Vencimento"
          required
          value={form.due_date}
          error={errors.due_date}
          onChange={(e) => set('due_date', e.target.value)}
        />
        <Textarea
          label="Observações"
          containerClassName="sm:col-span-2"
          value={form.notes}
          maxLength={1000}
          onChange={(e) => set('notes', e.target.value)}
        />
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

function SettleModal({ kind, row, onClose }: { kind: AccountsKind; row: AccountRow; onClose: () => void }) {
  const cfg = CONFIG[kind]
  const toast = useToast()
  const [date, setDate] = useState(todayISO())
  const [amount, setAmount] = useState<number | null>(row.amount)
  const [method, setMethod] = useState(row.payment_method ?? '')
  const [errors, setErrors] = useState<{ date?: string; amount?: string }>({})

  const mut = useInvalidatingMutation(async () => {
    return unwrap(
      await supabase
        .from(cfg.table)
        .update({
          [cfg.settledDateField]: date,
          [cfg.settledAmountField]: amount,
          payment_method: method || null,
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
      </form>
    </Modal>
  )
}
