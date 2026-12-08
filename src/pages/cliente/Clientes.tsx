import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardList, MapPin, Pencil, Plus, Search, Trash2, Users, Wallet } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  KpiCard,
  PageHeader,
  StatLabel,
  useToast,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { rememberClient } from '@/components/layout/nav'
import { ClientFormModal } from '@/components/cliente/ClientFormModal'
import { HatchBar } from '@/components/cliente/HatchBar'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { useClients, useInvalidateCliente } from '@/components/cliente/queries'
import { initials, matchesSearch, pct } from '@/components/cliente/utils'
import { formatBRL, formatPercent } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { ClientView } from '@/lib/types'

type StatusFilter = 'ativos' | 'inativos' | 'todos'

export default function Clientes() {
  const toast = useToast()
  const clients = useClients()
  const invalidate = useInvalidateCliente()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>('ativos')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ClientView | null>(null)
  const [deleting, setDeleting] = useState<ClientView | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)

  const all = useMemo(() => clients.data ?? [], [clients.data])

  const filtered = useMemo(
    () =>
      all.filter(
        (c) =>
          (status === 'todos' || (status === 'ativos' ? c.active : !c.active)) &&
          matchesSearch(search, c.name, c.address, c.document, c.email, c.phone),
      ),
    [all, search, status],
  )

  const kpis = useMemo(() => {
    const base = all.filter((c) => status === 'todos' || (status === 'ativos' ? c.active : !c.active))
    return {
      count: base.length,
      ativos: all.filter((c) => c.active).length,
      saldo: base.reduce((s, c) => s + c.saldo, 0),
      orcado: base.reduce((s, c) => s + c.total_orcado, 0),
      comprado: base.reduce((s, c) => s + c.total_comprado, 0),
      negativos: base.filter((c) => c.saldo < 0).length,
    }
  }, [all, status])

  function openNew() {
    setEditing(null)
    setFormOpen(true)
  }

  async function handleDelete() {
    if (!deleting) return
    setDeletingBusy(true)
    try {
      const { error } = await supabase.from('clients').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Cliente excluído.')
      setDeleting(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setDeletingBusy(false)
    }
  }

  const scopeLabel = status === 'ativos' ? 'clientes ativos' : status === 'inativos' ? 'clientes inativos' : 'todos os clientes'

  return (
    <div>
      <PageHeader
        title="Clientes"
        subtitle="Obras e clientes com saldo de caixa e orçamento"
        actions={
          <Button icon={<Plus size={16} />} onClick={openNew}>
            Novo cliente
          </Button>
        }
      />

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Total de clientes"
          value={String(kpis.count)}
          icon={<Users size={17} />}
          loading={clients.isLoading}
          hint={`${kpis.ativos} ativo(s) no total`}
        />
        <KpiCard
          variant="accent"
          title="Saldo total"
          value={kpis.saldo}
          icon={<Wallet size={17} />}
          loading={clients.isLoading}
          hint={kpis.negativos ? `${kpis.negativos} cliente(s) com saldo negativo` : `Soma dos caixas — ${scopeLabel}`}
        />
        <KpiCard
          title="Total orçado"
          value={kpis.orcado}
          icon={<ClipboardList size={17} />}
          loading={clients.isLoading}
          hint="Itens não cancelados"
        />
        <KpiCard
          title="Total comprado"
          value={kpis.comprado}
          loading={clients.isLoading}
          hint={kpis.orcado > 0 ? `${formatPercent(kpis.comprado / kpis.orcado)} do orçado` : 'Sem orçamento cadastrado'}
        />
      </div>

      {/* Filtros */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Input
          aria-label="Buscar cliente"
          placeholder="Buscar por nome, endereço, documento..."
          leftIcon={<Search size={16} />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          containerClassName="w-full sm:max-w-sm"
          className="rounded-full"
        />
        <SegmentedControl<StatusFilter>
          label="Filtrar por situação"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'ativos', label: 'Ativos' },
            { value: 'inativos', label: 'Inativos' },
            { value: 'todos', label: 'Todos' },
          ]}
        />
      </div>

      {/* Lista */}
      <div className="mt-4">
        {clients.isLoading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Card key={i} className="h-[300px] animate-pulse" aria-hidden="true">
                <div className="h-10 w-2/3 rounded-full bg-white/5" />
                <div className="mt-6 h-10 w-1/2 rounded-xl bg-white/5" />
                <div className="mt-6 h-24 rounded-sub bg-white/5" />
              </Card>
            ))}
          </div>
        ) : clients.isError ? (
          <Card>
            <QueryError error={clients.error} onRetry={() => void clients.refetch()} />
          </Card>
        ) : all.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Users size={22} />}
              title="Nenhum cliente cadastrado"
              description="Cadastre o primeiro cliente/obra para controlar o caixa e o orçamento."
              action={
                <Button icon={<Plus size={16} />} onClick={openNew}>
                  Novo cliente
                </Button>
              }
            />
          </Card>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Search size={22} />}
              title="Nenhum cliente encontrado"
              description="Ajuste a busca ou o filtro de situação."
            />
          </Card>
        ) : (
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {filtered.map((c) => (
              <li key={c.id}>
                <ClientCard
                  client={c}
                  onEdit={() => {
                    setEditing(c)
                    setFormOpen(true)
                  }}
                  onDelete={() => setDeleting(c)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <ClientFormModal open={formOpen} onClose={() => setFormOpen(false)} client={editing} />

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={deletingBusy}
        title="Excluir cliente"
        confirmLabel="Excluir cliente"
        message={
          <div className="space-y-2">
            <p>
              Tem certeza que deseja excluir <strong className="text-fg">{deleting?.name}</strong>?
            </p>
            <p className="rounded-sub border border-negative/30 bg-negative-soft px-3 py-2 text-negative">
              Todos os lançamentos do <strong>caixa</strong> e todos os itens do <strong>orçamento</strong> deste cliente
              também serão apagados. Esta ação não pode ser desfeita.
            </p>
          </div>
        }
      />
    </div>
  )
}

function ClientCard({ client: c, onEdit, onDelete }: { client: ClientView; onEdit: () => void; onDelete: () => void }) {
  const max = Math.max(c.total_orcado, c.total_comprado, 1)
  const consumed = pct(c.total_comprado, c.total_orcado)
  return (
    <Card className={cn('flex h-full flex-col gap-5', !c.active && 'opacity-70')}>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-edge bg-subtle text-sm font-semibold text-fg"
        >
          {initials(c.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[15px] font-medium text-fg" title={c.name}>
              {c.name}
            </h2>
            {!c.active && <Badge variant="neutral">Inativo</Badge>}
          </div>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted" title={c.address ?? undefined}>
            <MapPin size={12} className="shrink-0" aria-hidden="true" />
            {c.address || 'Endereço da obra não informado'}
          </p>
        </div>
        <div className="flex shrink-0 gap-1">
          <IconButton size="sm" label={`Editar ${c.name}`} icon={<Pencil size={14} />} onClick={onEdit} />
          <IconButton
            size="sm"
            label={`Excluir ${c.name}`}
            icon={<Trash2 size={14} />}
            onClick={onDelete}
            className="hover:border-negative/50 hover:text-negative"
          />
        </div>
      </div>

      <div>
        <span className="text-xs text-muted">Saldo do caixa</span>
        <p
          className={cn(
            'mt-1 text-[30px] font-semibold leading-none tracking-tight tabular-nums',
            c.saldo < 0 ? 'text-negative' : 'text-positive',
          )}
        >
          {formatBRL(c.saldo)}
        </p>
      </div>

      <div className="rounded-sub bg-subtle p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <StatLabel tone="orange">Orçado x comprado</StatLabel>
          <span className="text-xs text-muted">
            <span className="font-semibold tabular-nums text-fg">{c.total_orcado > 0 ? formatPercent(consumed / 100) : '—'}</span>{' '}
            consumido
          </span>
        </div>
        <div className="space-y-3">
          <HatchBar
            label="Orçado"
            value={formatBRL(c.total_orcado)}
            percent={(c.total_orcado / max) * 100}
            fillClassName="bg-white"
          />
          <HatchBar
            label="Comprado"
            value={formatBRL(c.total_comprado)}
            percent={(c.total_comprado / max) * 100}
            fillClassName="bg-orange"
          />
        </div>
      </div>

      <div className="mt-auto grid grid-cols-2 gap-2">
        <Link
          to={`/cliente/${c.id}/caixa`}
          onClick={() => rememberClient(c.id)}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-white text-sm font-medium text-ink transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/60"
        >
          <Wallet size={15} /> Caixa
        </Link>
        <Link
          to={`/cliente/${c.id}/orcamento`}
          onClick={() => rememberClient(c.id)}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-edge text-sm font-medium text-fg transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/60"
        >
          <ClipboardList size={15} /> Orçamento
        </Link>
      </div>
    </Card>
  )
}
