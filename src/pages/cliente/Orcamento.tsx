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
import { ClientNotFound } from '@/components/cliente/ClientNotFound'
import { ClientSelector } from '@/components/cliente/ClientSelector'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { useBudgetItems, useInvalidateCliente } from '@/components/cliente/queries'
import { useClientRoute } from '@/components/cliente/useClientRoute'
import { ObraPlanilhaHeader, ReadOnlyBanner, isReadOnlyClient } from '@/components/cliente/ObraHeader'
import { matchesSearch, pct } from '@/components/cliente/utils'
import { formatBRL, formatDate, formatPercent } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { BudgetItem, BudgetStatus } from '@/lib/types'

type StatusFilter = 'todos' | BudgetStatus

const fmtQty = (q: number) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(q)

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
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<BudgetItem | null>(null)
  const [deleting, setDeleting] = useState<BudgetItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [buyingId, setBuyingId] = useState<string | null>(null)

  const items = useMemo(() => budget.data ?? [], [budget.data])

  const kpis = useMemo(() => {
    let orcado = 0
    let comprado = 0
    let aComprar = 0
    for (const i of items) {
      if (i.status !== 'cancelado') orcado += i.total
      if (i.status === 'comprado') comprado += i.total
      if (i.status === 'orcado') aComprar += i.total
    }
    return { orcado, comprado, aComprar }
  }, [items])

  const byCategory = useMemo(() => {
    const map = new Map<string, { total: number; comprado: number }>()
    for (const i of items) {
      if (i.status === 'cancelado') continue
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
          matchesSearch(search, i.description, i.category, i.subcategory, i.supplier, i.payment_method, i.notes),
      ),
    [items, status, search],
  )
  const filteredTotal = useMemo(
    () => filtered.reduce((s, i) => (i.status === 'cancelado' ? s : s + i.total), 0),
    [filtered],
  )

  if (clients.isLoading) return <PageSpinner />
  if (clients.isError)
    return (
      <Card>
        <QueryError error={clients.error} onRetry={() => void clients.refetch()} />
      </Card>
    )
  if (!client) return <ClientNotFound title="Orçamento" />

  const readOnly = isReadOnlyClient(client)
  const consumed = pct(kpis.comprado, kpis.orcado)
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
      toast.success(`"${item.description}" marcado como comprado e abatido no caixa.`)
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
        subtitle={client.address || 'Itens orçados e comprados da obra'}
        actions={
          <>
            <ClientSelector clients={clients.data ?? []} currentId={id} section="orcamento" />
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
      <ObraPlanilhaHeader client={client} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          variant="accent"
          title="Total orçado"
          value={kpis.orcado}
          icon={<ClipboardList size={17} />}
          loading={budget.isLoading}
          hint="Exceto itens cancelados"
        />
        <KpiCard
          title="Total comprado"
          value={kpis.comprado}
          icon={<ShoppingCart size={17} />}
          loading={budget.isLoading}
          hint="Abatido no caixa do cliente"
        />
        <KpiCard title="A comprar" value={kpis.aComprar} loading={budget.isLoading} hint="Itens com status Orçado" />
        <KpiCard
          title="Saldo do caixa após compras"
          value={saldo}
          tone={saldo < 0 ? 'negative' : 'positive'}
          icon={<Wallet size={17} />}
          loading={budget.isLoading}
          hint={
            kpis.aComprar > 0 ? (
              <>
                Após comprar o restante:{' '}
                <span className={cn('font-medium', saldo - kpis.aComprar < 0 ? 'text-negative' : 'text-fg')}>
                  {formatBRL(saldo - kpis.aComprar)}
                </span>
              </>
            ) : (
              'Saldo atual do caixa'
            )
          }
        />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <Card className="flex flex-col">
          <CardHeader title="% do orçamento comprado" />
          <div className="flex flex-1 flex-col items-center justify-center">
            <Gauge
              value={Math.min(consumed, 100)}
              label={Math.round(consumed)}
              suffix="%"
              color={consumed > 100 ? '#FF5A4E' : '#3DDC84'}
              caption={
                kpis.orcado > 0
                  ? `${formatBRL(kpis.comprado)} de ${formatBRL(kpis.orcado)} comprados`
                  : 'Nenhum item orçado ainda'
              }
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="Orçamento por categoria" subtitle="Participação de cada categoria no total orçado" />
          {budget.isLoading ? (
            <div className="h-[230px] animate-pulse rounded-sub bg-white/5" />
          ) : byCategory.length === 0 ? (
            <EmptyState title="Sem itens no orçamento" description="Adicione itens para ver a distribuição." />
          ) : (
            <div className="overflow-x-auto">
              <ul
                className="flex gap-3"
                style={{ minWidth: byCategory.length * 96 }}
                aria-label="Orçamento por categoria"
              >
                {byCategory.map((c, idx) => {
                  const share = pct(c.total, kpis.orcado)
                  const style = BAR_STYLES[idx % BAR_STYLES.length]
                  return (
                    <li key={c.category} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                      <div
                        className="relative h-[190px] w-full overflow-hidden rounded-[14px] bg-hatch"
                        title={`${c.category}: ${formatBRL(c.total)} orçado, ${formatBRL(c.comprado)} comprado`}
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
                { value: 'orcado', label: 'Orçado' },
                { value: 'cancelado', label: 'Cancelado' },
              ]}
            />
          }
        />
        <Input
          aria-label="Buscar item"
          placeholder="Buscar por item, categoria ou fornecedor"
          leftIcon={<Search size={16} />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          containerClassName="mb-4 sm:max-w-md"
          className="rounded-full"
        />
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
                : 'Adicione materiais, serviços e mão de obra. Itens marcados como comprados abatem no caixa do cliente.'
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
                <TH align="right">Qtd</TH>
                <TH align="right">Valor unit.</TH>
                <TH align="right">Total</TH>
                <TH>Status</TH>
                <TH align="right">
                  <span className="sr-only">Ações</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {filtered.length === 0 ? (
                <TEmpty colSpan={11}>Nenhum item corresponde aos filtros.</TEmpty>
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
                        <span>
                          {i.supplier}
                          {i.party_id && (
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
                    <TD className="whitespace-nowrap">{i.payment_method || <span className="text-muted">—</span>}</TD>
                    <TD numeric>{fmtQty(i.quantity)}</TD>
                    <TD numeric>{formatBRL(i.unit_price)}</TD>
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
                  <TD colSpan={8} className="text-muted">
                    Total {status === 'todos' && !search ? '' : '(filtrado) '}— exceto cancelados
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
                  A saída correspondente no caixa do cliente também será removida.
                </p>
              )}
            </div>
          )
        }
      />
    </div>
  )
}
