import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ClipboardList, Lock, Pencil, Plus, Search, ShoppingCart, Trash2, Wallet } from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Gauge,
  IconButton,
  Input,
  KpiCard,
  PageHeader,
  PageSpinner,
  Select,
  StatusBadge,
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
import { BudgetItemModal } from '@/components/cliente/BudgetItemModal'
import { MoverSaidasBanner } from '@/components/cliente/MoverSaidasBanner'
import { ClientNotFound } from '@/components/cliente/ClientNotFound'
import { ClientSelector } from '@/components/cliente/ClientSelector'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { isObra, useBudgetItems, useInvalidateCliente } from '@/components/cliente/queries'
import { useClientRoute } from '@/components/cliente/useClientRoute'
import { ObraPlanilhaHeader, ReadOnlyBanner, isReadOnlyClient } from '@/components/cliente/ObraHeader'
import { matchesSearch, pct } from '@/components/cliente/utils'
import { PaymentCell } from '@/components/cliente/PaymentCell'
import { PartyStars, useBankAccounts } from '@/components/empresa/lookups'
import { bankLabel } from '@/lib/payment'
import { formatBRL, formatDate, formatPercent } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { BudgetItem, BudgetStatus } from '@/lib/types'

type StatusFilter = 'todos' | BudgetStatus

const BAR_STYLES = [
  { fill: 'bg-brand', text: 'text-white' },
  { fill: 'bg-yellow', text: 'text-ink' },
  { fill: 'bg-white', text: 'text-ink' },
]

export default function Orcamento() {
  const toast = useToast()
  const { id, clients, client } = useClientRoute()
  const budget = useBudgetItems(id)
  const invalidate = useInvalidateCliente()

  const [status, setStatus] = useState<StatusFilter>('todos')
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [subFilter, setSubFilter] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<BudgetItem | null>(null)
  const [deleting, setDeleting] = useState<BudgetItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [buyingId, setBuyingId] = useState<string | null>(null)

  const items = useMemo(() => budget.data ?? [], [budget.data])

  const banks = useBankAccounts()

  const kpis = useMemo(() => {
    let comprado = 0
    let qtdComprados = 0
    let pendente = 0
    let qtdPendentes = 0
    for (const i of items) {
      if (i.status === 'comprado') {
        comprado += i.total
        qtdComprados += 1
      }
      // legado: itens do antigo status "Orçado" (não abatem o caixa)
      if (i.status === 'orcado') {
        pendente += i.total
        qtdPendentes += 1
      }
    }
    return { comprado, qtdComprados, pendente, qtdPendentes }
  }, [items])

  const byCategory = useMemo(() => {
    const map = new Map<string, { total: number; comprado: number }>()
    for (const i of items) {
      if (i.status !== 'comprado') continue
      const cur = map.get(i.category) ?? { total: 0, comprado: 0 }
      cur.total += i.total
      if (i.status === 'comprado') cur.comprado += i.total
      map.set(i.category, cur)
    }
    const sorted = Array.from(map, ([category, v]) => ({ category, ...v })).sort((a, b) => b.total - a.total)
    if (sorted.length <= 6) return sorted
    const top = sorted.slice(0, 5)
    const rest = sorted.slice(5).reduce(
      (acc, r) => ({ ...acc, total: acc.total + r.total, comprado: acc.comprado + r.comprado }),
      { category: 'Outros', total: 0, comprado: 0 },
    )
    return [...top, rest]
  }, [items])

  const categories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category))).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [items],
  )
  const suppliers = useMemo(
    () =>
      Array.from(new Set(items.map((i) => i.supplier).filter((s): s is string => !!s))).sort((a, b) =>
        a.localeCompare(b, 'pt-BR'),
      ),
    [items],
  )

  const subcategories = useMemo(
    () => Array.from(new Set(items.map((i) => i.subcategory).filter((x): x is string => !!x))),
    [items],
  )

  const filtered = useMemo(
    () =>
      items.filter(
        (i) =>
          (status === 'todos' || i.status === status) &&
          (!catFilter || i.category === catFilter) &&
          (subFilter === '__none' ? !i.subcategory : !subFilter || i.subcategory === subFilter) &&
          matchesSearch(search, i.description, i.category, i.subcategory, i.supplier, i.payment_method, i.notes),
      ),
    [items, status, search, catFilter, subFilter],
  )
  const subFilterOptions = useMemo(
    () =>
      Array.from(
        new Set(
          items
            .filter((i) => !catFilter || i.category === catFilter)
            .map((i) => i.subcategory)
            .filter((x): x is string => !!x),
        ),
      ).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [items, catFilter],
  )
  const filterOn = !!(catFilter || subFilter || search || status !== 'todos')
  const filteredTotal = useMemo(
    () => filtered.reduce((s, i) => (i.status === 'comprado' ? s + i.total : s), 0),
    [filtered],
  )
  const filteredBought = useMemo(() => filtered.filter((i) => i.status === 'comprado').length, [filtered])

  if (clients.isLoading) return <PageSpinner />
  if (clients.isError)
    return (
      <Card>
        <QueryError error={clients.error} onRetry={() => void clients.refetch()} />
      </Card>
    )
  if (!client) return <ClientNotFound title="Orçamento" />

  const readOnly = isReadOnlyClient(client)
  const entradas = client.total_entradas
  const consumed = pct(kpis.comprado, entradas)
  const saldo = client.saldo

  function openNew() {
    setEditing(null)
    setModalOpen(true)
  }

  async function markAsBought(item: BudgetItem) {
    if (item.total <= 0) {
      toast.error('Informe o valor do item antes de marcá-lo como comprado.')
      return
    }
    setBuyingId(item.id)
    try {
      const { error } = await supabase.from('budget_items').update({ status: 'comprado' }).eq('id', item.id)
      if (error) throw error
      await invalidate()
      toast.success(`"${item.description}" marcado como comprado e abatido no caixa da obra.`)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBuyingId(null)
    }
  }

  async function handleDelete() {
    if (!deleting) return
    setBusy(true)
    try {
      const { error } = await supabase.from('budget_items').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Item excluído.')
      setDeleting(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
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
        title="Orçamento"
        subtitle={client.address || 'Itens comprados para a obra'}
        actions={
          <>
            <ClientSelector clients={(clients.data ?? []).filter((c) => isObra(c) || c.id === id)} currentId={id} section="orcamento" />
            <Link
              to={`/cliente/${client.id}/caixa`}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-edge px-5 text-sm font-medium text-fg transition-colors hover:bg-hover"
            >
              <Wallet size={16} /> Caixa
            </Link>
            {!readOnly && (
              <Button icon={<Plus size={16} />} onClick={openNew}>
                Novo item
              </Button>
            )}
          </>
        }
      />

      <ReadOnlyBanner client={client} />
      <MoverSaidasBanner clientId={client.id} readOnly={readOnly} />
      <ObraPlanilhaHeader client={client} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          variant="accent"
          title="Total comprado"
          value={kpis.comprado}
          icon={<ShoppingCart size={17} />}
          loading={budget.isLoading}
          hint="Abatido no caixa da obra"
        />
        <KpiCard
          title="Entradas no caixa"
          value={entradas}
          icon={<Wallet size={17} />}
          loading={budget.isLoading}
          hint="Créditos recebidos do cliente"
        />
        <KpiCard
          title="Itens comprados"
          value={kpis.qtdComprados}
          format={(n) => String(n)}
          icon={<ClipboardList size={17} />}
          loading={budget.isLoading}
          hint={
            kpis.qtdPendentes > 0
              ? `${kpis.qtdPendentes} pendente(s) — ${formatBRL(kpis.pendente)} ainda não abatidos`
              : `${items.length} item(ns) no total`
          }
        />
        <KpiCard
          title="Saldo do caixa"
          value={saldo}
          tone={saldo < 0 ? 'negative' : 'positive'}
          icon={<Wallet size={17} />}
          loading={budget.isLoading}
          hint="Saldo atual do caixa da obra"
        />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <Card className="flex flex-col">
          <CardHeader title="% do caixa usado em compras" />
          <div className="flex flex-1 flex-col items-center justify-center">
            <Gauge
              value={Math.min(consumed, 100)}
              label={Math.round(consumed)}
              suffix="%"
              color={consumed > 100 ? '#FF5A4E' : '#3DDC84'}
              caption={
                entradas > 0
                  ? `${formatBRL(kpis.comprado)} de ${formatBRL(entradas)} de entradas`
                  : 'Nenhuma entrada no caixa ainda'
              }
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="Compras por categoria" subtitle="Participação de cada categoria no total comprado" />
          {budget.isLoading ? (
            <div className="h-[230px] animate-pulse rounded-sub bg-white/5" />
          ) : byCategory.length === 0 ? (
            <EmptyState title="Sem compras" description="Adicione itens comprados para ver a distribuição." />
          ) : (
            <div className="overflow-x-auto">
              <ul
                className="flex gap-3"
                style={{ minWidth: byCategory.length * 96 }}
                aria-label="Compras por categoria"
              >
                {byCategory.map((c, idx) => {
                  const share = pct(c.total, kpis.comprado)
                  const style = BAR_STYLES[idx % BAR_STYLES.length]
                  return (
                    <li key={c.category} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                      <div
                        className="relative h-[190px] w-full overflow-hidden rounded-[14px] bg-hatch"
                        title={`${c.category}: ${formatBRL(c.total)} comprado`}
                      >
                        <div
                          className={cn(
                            'absolute inset-x-0 bottom-0 rounded-[12px] p-2.5 transition-[height] duration-500',
                            style.fill,
                          )}
                          style={{ height: `max(${share}%, 34px)` }}
                        >
                          <span className={cn('text-xs font-semibold tabular-nums', style.text)}>
                            {formatPercent(share / 100, share < 10 ? 1 : 0)}
                          </span>
                        </div>
                      </div>
                      <span className="w-full truncate text-center text-xs text-muted" title={c.category}>
                        {c.category}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-fg">{formatBRL(c.total)}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader
          title="Itens do orçamento"
          subtitle={`${filtered.length} de ${items.length} item(ns)`}
          actions={
            <SegmentedControl<StatusFilter>
              label="Filtrar por status"
              value={status}
              onChange={setStatus}
              options={[
                { value: 'todos', label: 'Todos' },
                { value: 'comprado', label: 'Comprado' },
                ...(kpis.qtdPendentes > 0 || status === 'orcado'
                  ? [{ value: 'orcado' as const, label: 'Pendente' }]
                  : []),
                { value: 'cancelado', label: 'Cancelado' },
              ]}
            />
          }
        />
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Input
            aria-label="Buscar item"
            placeholder="Buscar por item, categoria ou fornecedor"
            leftIcon={<Search size={16} />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-full"
          />
          <Select
            aria-label="Filtrar por categoria"
            value={catFilter}
            onChange={(e) => {
              setCatFilter(e.target.value)
              setSubFilter('')
            }}
          >
            <option value="">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Select aria-label="Filtrar por subcategoria" value={subFilter} onChange={(e) => setSubFilter(e.target.value)}>
            <option value="">Todas as subcategorias</option>
            {subFilterOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="__none">Sem subcategoria</option>
          </Select>
          {filterOn && (
            <Button
              variant="ghost"
              onClick={() => {
                setSearch('')
                setCatFilter('')
                setSubFilter('')
                setStatus('todos')
              }}
            >
              Limpar
            </Button>
          )}
        </div>
        {filterOn && items.length > 0 && (
          <div
            data-testid="total-filtrado"
            className="mb-4 grid grid-cols-1 gap-3 rounded-sub border border-brand/40 bg-brand-soft p-4 sm:grid-cols-3"
          >
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Total comprado (filtrado)</p>
              <p className="text-xl font-semibold tabular-nums text-fg">{formatBRL(filteredTotal)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Itens</p>
              <p className="text-xl font-semibold tabular-nums text-fg">
                {filteredBought} comprado(s) de {filtered.length}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">% do total comprado</p>
              <p className="text-xl font-semibold tabular-nums text-fg">
                {formatPercent(kpis.comprado > 0 ? filteredTotal / kpis.comprado : 0)}
              </p>
            </div>
          </div>
        )}
        {budget.isError ? (
          <QueryError error={budget.error} onRetry={() => void budget.refetch()} />
        ) : budget.isLoading ? (
          <PageSpinner />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={22} />}
            title="Orçamento vazio"
            description={
              readOnly
                ? 'Esta obra não tem itens de orçamento.'
                : 'Adicione materiais, serviços e mão de obra comprados. Cada item abate no caixa da obra.'
            }
            action={
              readOnly ? undefined : (
                <Button icon={<Plus size={16} />} onClick={openNew}>
                  Novo item
                </Button>
              )
            }
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>Data</TH>
                <TH>Item</TH>
                <TH>Categoria</TH>
                <TH>Sub-categoria</TH>
                <TH>Fornecedor</TH>
                <TH>Pgto</TH>
                <TH align="right">Valor</TH>
                <TH>Status</TH>
                <TH align="right">
                  <span className="sr-only">Ações</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {filtered.length === 0 ? (
                <TEmpty colSpan={9}>Nenhum item corresponde aos filtros.</TEmpty>
              ) : (
                filtered.map((i) => (
                  <TR key={i.id} className={cn(i.status === 'cancelado' && 'text-muted')}>
                    <TD className="whitespace-nowrap tabular-nums">{formatDate(i.item_date)}</TD>
                    <TD className="min-w-[180px]">
                      <span className={cn('font-medium', i.status === 'cancelado' && 'line-through')}>
                        {i.description}
                      </span>
                      {i.notes && <span className="mt-0.5 block text-xs text-muted">{i.notes}</span>}
                    </TD>
                    <TD className="whitespace-nowrap">{i.category}</TD>
                    <TD className="whitespace-nowrap">{i.subcategory || <span className="text-muted">—</span>}</TD>
                    <TD className="whitespace-nowrap">
                      {i.supplier ? (
                        <span className="block">
                          {i.supplier}
                          {i.party_id && (
                            <span
                              className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-brand align-middle"
                              title="Vinculado ao cadastro"
                              aria-hidden="true"
                            />
                          )}
                          <PartyStars partyId={i.party_id} name={i.supplier} />
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </TD>
                    <TD className="whitespace-nowrap">
                      <PaymentCell
                        method={i.payment_method}
                        bank={i.bank_account_id ? bankLabel(banks.byId.get(i.bank_account_id)) || null : null}
                      />
                    </TD>
                    <TD numeric className={cn('font-semibold', i.status === 'cancelado' && 'line-through')}>
                      {formatBRL(i.total)}
                    </TD>
                    <TD>
                      <StatusBadge status={i.status} />
                    </TD>
                    <TD align="right" className="whitespace-nowrap">
                      {readOnly ? (
                        <span title="Obra somente leitura" className="text-muted">
                          <Lock size={14} aria-label="Somente leitura" />
                        </span>
                      ) : (
                      <div className="inline-flex items-center gap-1">
                        {i.status === 'orcado' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 px-3 text-xs"
                            icon={<ShoppingCart size={13} />}
                            loading={buyingId === i.id}
                            onClick={() => void markAsBought(i)}
                            title="Marcar como comprado (abate no caixa)"
                          >
                            Marcar como comprado
                          </Button>
                        )}
                        <IconButton
                          size="sm"
                          label={`Editar ${i.description}`}
                          icon={<Pencil size={14} />}
                          onClick={() => {
                            setEditing(i)
                            setModalOpen(true)
                          }}
                        />
                        <IconButton
                          size="sm"
                          label={`Excluir ${i.description}`}
                          icon={<Trash2 size={14} />}
                          onClick={() => setDeleting(i)}
                          className="hover:border-negative/50 hover:text-negative"
                        />
                      </div>
                      )}
                    </TD>
                  </TR>
                ))
              )}
            </TBody>
            {filtered.length > 0 && (
              <TFoot>
                <tr>
                  <TD colSpan={6} className="text-muted">
                    Total comprado {filterOn ? '(filtrado) ' : ''}— abatido no caixa da obra
                  </TD>
                  <TD numeric>{formatBRL(filteredTotal)}</TD>
                  <TD colSpan={2} />
                </tr>
              </TFoot>
            )}
          </Table>
        )}
      </Card>

      <BudgetItemModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        client={client}
        item={editing}
        categories={categories}
        suppliers={suppliers}
        subcategories={subcategories}
      />

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={busy}
        title="Excluir item do orçamento"
        confirmLabel="Excluir item"
        message={
          deleting && (
            <div className="space-y-2">
              <p>
                Excluir <strong className="text-fg">{deleting.description}</strong> ({formatBRL(deleting.total)})?
              </p>
              {deleting.status === 'comprado' && (
                <p className="rounded-sub border border-brand/30 bg-brand-soft px-3 py-2 text-fg">
                  A saída correspondente no caixa da obra também será removida.
                </p>
              )}
            </div>
          )
        }
      />
    </div>
  )
}
