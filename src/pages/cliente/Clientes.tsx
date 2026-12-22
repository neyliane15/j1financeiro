import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Archive, ClipboardList, Hash, HardHat, MapPin, Pencil, Plus, Search, Trash2, Users, Wallet } from 'lucide-react'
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
import { isObra, useClients, useInvalidateCliente } from '@/components/cliente/queries'
import { ConcludeObraDialog, ObraStatusMenu, clientStatus, isOpenStatus } from '@/components/cliente/status'
import { initials, matchesSearch, pct } from '@/components/cliente/utils'
import { useBusinessUnits } from '@/components/cadastros/queries'
import { UnitBadge } from '@/components/cadastros/UnitBadge'
import { formatBRL, formatDate, formatPercent } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { BusinessUnit, ClientView } from '@/lib/types'

type StatusFilter = 'todos' | 'em_andamento' | 'ativo'

export default function Clientes() {
  const toast = useToast()
  const clients = useClients()
  const units = useBusinessUnits()
  const invalidate = useInvalidateCliente()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>('todos')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ClientView | null>(null)
  const [deleting, setDeleting] = useState<ClientView | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [concluding, setConcluding] = useState<ClientView | null>(null)

  const unitById = useMemo(() => new Map((units.data ?? []).map((u) => [u.id, u])), [units.data])
  // só clientes de OBRA entram na Caixa da Obra (projetos ficam em Cadastros → Clientes)
  const all = useMemo(() => (clients.data ?? []).filter(isObra), [clients.data])
  // página principal: só obras ativas e em andamento (concluídas/inativas ficam no Arquivo de obras)
  const open = useMemo(() => all.filter((c) => isOpenStatus(clientStatus(c))), [all])
  const archivedCount = all.length - open.length

  const filtered = useMemo(
    () =>
      open.filter(
        (c) =>
          (status === 'todos' || clientStatus(c) === status) &&
          matchesSearch(search, c.name, c.obra_name, c.cash_number, c.address, c.document, c.email, c.phone),
      ),
    [open, search, status],
  )

  const groups = useMemo(
    () =>
      [
        { key: 'em_andamento', label: 'Em andamento', items: filtered.filter((c) => clientStatus(c) === 'em_andamento') },
        { key: 'ativo', label: 'Ativos', items: filtered.filter((c) => clientStatus(c) === 'ativo') },
      ].filter((g) => g.items.length > 0),
    [filtered],
  )

  const kpis = useMemo(() => {
    const base = open.filter((c) => status === 'todos' || clientStatus(c) === status)
    return {
      count: base.length,
      andamento: open.filter((c) => clientStatus(c) === 'em_andamento').length,
      ativos: open.filter((c) => clientStatus(c) === 'ativo').length,
      saldo: base.reduce((s, c) => s + c.saldo, 0),
      entradas: base.reduce((s, c) => s + c.total_entradas, 0),
      comprado: base.reduce((s, c) => s + c.total_comprado, 0),
      custoTotal: base.reduce((s, c) => s + (c.custo_total_obra ?? c.total_saidas), 0),
      custosJ1: base.reduce((s, c) => s + (c.custos_j1 ?? 0), 0),
      negativos: base.filter((c) => c.saldo < 0).length,
    }
  }, [open, status])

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

  const scopeLabel = status === 'ativo' ? 'obras ativas' : status === 'em_andamento' ? 'obras em andamento' : 'obras abertas'

  return (
    <div>
      <PageHeader
        title="Clientes"
        subtitle="Obras ativas e em andamento, com saldo de caixa e orçamento"
        actions={
          <>
            <Link
              to="/cliente/arquivo"
              className="inline-flex h-10 items-center gap-2 rounded-full border border-edge px-5 text-sm font-medium text-fg transition-colors hover:bg-hover"
            >
              <Archive size={16} /> Arquivo de obras
              {archivedCount > 0 && (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs tabular-nums text-muted">{archivedCount}</span>
              )}
            </Link>
            <Button icon={<Plus size={16} />} onClick={openNew}>
              Novo cliente
            </Button>
          </>
        }
      />

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Obras abertas"
          value={String(kpis.count)}
          icon={<Users size={17} />}
          loading={clients.isLoading}
          hint={`${kpis.andamento} em andamento · ${kpis.ativos} ativa(s)`}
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
          title="Total comprado"
          value={kpis.comprado}
          icon={<ClipboardList size={17} />}
          loading={clients.isLoading}
          hint={
            kpis.entradas > 0
              ? `${formatPercent(kpis.comprado / kpis.entradas)} das entradas`
              : 'Itens do orçamento abatidos no caixa'
          }
        />
        <KpiCard
          title="Custo total das obras"
          value={kpis.custoTotal}
          icon={<HardHat size={17} />}
          loading={clients.isLoading}
          hint={kpis.custosJ1 > 0 ? `Inclui ${formatBRL(kpis.custosJ1)} de custos J1` : 'Saídas da caixinha + custos J1'}
        />
      </div>

      {/* Filtros */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Input
          aria-label="Buscar cliente"
          placeholder="Buscar por nome, obra, caixa nº, endereço..."
          leftIcon={<Search size={16} />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          containerClassName="w-full sm:max-w-sm"
          className="rounded-full"
        />
        <SegmentedControl<StatusFilter>
          label="Filtrar por status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'todos', label: 'Todas' },
            { value: 'em_andamento', label: 'Em andamento' },
            { value: 'ativo', label: 'Ativas' },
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
        ) : open.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Archive size={22} />}
              title="Nenhuma obra ativa"
              description="Todas as obras estão concluídas ou inativas. Consulte o Arquivo de obras ou cadastre um novo cliente."
              action={
                <Link
                  to="/cliente/arquivo"
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-5 text-sm font-medium text-ink hover:bg-white/90"
                >
                  <Archive size={16} /> Abrir Arquivo de obras
                </Link>
              }
            />
          </Card>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Search size={22} />}
              title="Nenhum cliente encontrado"
              description="Ajuste a busca ou o filtro de status."
            />
          </Card>
        ) : (
          <div className="space-y-6">
            {groups.map((g) => (
              <section key={g.key} aria-label={g.label}>
                <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-muted">
                  <span
                    className={cn('h-3 w-[2px] rounded-full', g.key === 'em_andamento' ? 'bg-yellow' : 'bg-brand')}
                    aria-hidden="true"
                  />
                  {g.label}
                  <span className="tabular-nums text-muted/70">({g.items.length})</span>
                </h2>
                <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
                  {g.items.map((c) => (
                    <li key={c.id}>
                      <ClientCard
                        client={c}
                        unit={c.business_unit_id ? unitById.get(c.business_unit_id) : undefined}
                        onEdit={() => {
                          setEditing(c)
                          setFormOpen(true)
                        }}
                        onDelete={() => setDeleting(c)}
                        onConclude={() => setConcluding(c)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      <ClientFormModal open={formOpen} onClose={() => setFormOpen(false)} client={editing} fixedKind="obra" />
      <ConcludeObraDialog client={concluding} onClose={() => setConcluding(null)} />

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
            <p className="text-xs">Dica: para tirar a obra da lista sem perder o histórico, use Concluir obra ou Inativar.</p>
          </div>
        }
      />
    </div>
  )
}

function ClientCard({
  client: c,
  unit,
  onEdit,
  onDelete,
  onConclude,
}: {
  client: ClientView
  unit?: BusinessUnit
  onEdit: () => void
  onDelete: () => void
  onConclude: () => void
}) {
  const max = Math.max(c.total_entradas, c.total_saidas, 1)
  const consumed = pct(c.total_saidas, c.total_entradas)
  return (
    <Card className="flex h-full flex-col gap-5">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-edge bg-subtle text-sm font-semibold text-fg"
        >
          {initials(c.name)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-medium text-fg" title={c.name}>
            {c.name}
          </h2>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted" title={c.address ?? undefined}>
            <MapPin size={12} className="shrink-0" aria-hidden="true" />
            {c.obra_name && <span className="text-fg/80">Obra {c.obra_name}</span>}
            {c.obra_name && c.address && <span aria-hidden="true">·</span>}
            <span className="truncate">{c.address || (c.obra_name ? '' : 'Endereço da obra não informado')}</span>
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

      <div className="-mt-2 flex flex-wrap items-center gap-1.5">
        <ObraStatusMenu client={c} onConclude={onConclude} />
        {c.cash_number && (
          <Badge variant="info" icon={<Hash size={11} aria-hidden="true" />}>
            Caixa {c.cash_number}
          </Badge>
        )}
        {unit && <UnitBadge unit={unit} />}
        {c.start_date && <span className="ml-1 text-[11px] text-muted">Início {formatDate(c.start_date)}</span>}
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
          <StatLabel tone="brand">Entradas x saídas</StatLabel>
          <span className="text-xs text-muted">
            <span className="font-semibold tabular-nums text-fg">{c.total_entradas > 0 ? formatPercent(consumed / 100) : '—'}</span>{' '}
            utilizado
          </span>
        </div>
        <div className="space-y-3">
          <HatchBar
            label="Entradas"
            value={formatBRL(c.total_entradas)}
            percent={(c.total_entradas / max) * 100}
            fillClassName="bg-white"
          />
          <HatchBar
            label="Saídas"
            value={formatBRL(c.total_saidas)}
            percent={(c.total_saidas / max) * 100}
            fillClassName="bg-brand"
          />
        </div>
      </div>

      <div className="mt-auto grid grid-cols-2 gap-2">
        <Link
          to={`/cliente/${c.id}/caixa`}
          onClick={() => rememberClient(c.id)}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-white text-sm font-medium text-ink transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
        >
          <Wallet size={15} /> Caixa
        </Link>
        <Link
          to={`/cliente/${c.id}/orcamento`}
          onClick={() => rememberClient(c.id)}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-edge text-sm font-medium text-fg transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
        >
          <ClipboardList size={15} /> Orçamento
        </Link>
      </div>
    </Card>
  )
}
