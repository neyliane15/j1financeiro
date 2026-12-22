import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { differenceInCalendarDays } from 'date-fns'
import { Archive, ArrowLeft, CalendarRange, CheckCircle2, ClipboardList, Hash, Search, Wallet } from 'lucide-react'
import { Badge, Card, EmptyState, Input, KpiCard, PageHeader, Select } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { rememberClient } from '@/components/layout/nav'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { isObra, useClients } from '@/components/cliente/queries'
import { ConcludeObraDialog, ObraStatusMenu, clientStatus, isOpenStatus } from '@/components/cliente/status'
import { durationLabel, matchesSearch } from '@/components/cliente/utils'
import { UnitBadge } from '@/components/cadastros/UnitBadge'
import { useBusinessUnits } from '@/components/cadastros/queries'
import { formatBRL, formatDate, parseISODate, todayISO } from '@/lib/format'
import type { ClientView } from '@/lib/types'

type Tab = 'concluido' | 'inativo' | 'todas'

const yearOf = (d: string | null | undefined) => (d ? Number(d.slice(0, 4)) : null)

export default function Arquivo() {
  const clients = useClients()
  const units = useBusinessUnits()
  const [tab, setTab] = useState<Tab>('concluido')
  const [search, setSearch] = useState('')
  const [year, setYear] = useState('')
  const [concluding, setConcluding] = useState<ClientView | null>(null)

  const unitById = useMemo(() => new Map((units.data ?? []).map((u) => [u.id, u])), [units.data])
  const all = useMemo(() => (clients.data ?? []).filter(isObra), [clients.data])
  const counts = useMemo(
    () => ({
      concluido: all.filter((c) => clientStatus(c) === 'concluido').length,
      inativo: all.filter((c) => clientStatus(c) === 'inativo').length,
      todas: all.filter((c) => !isOpenStatus(clientStatus(c))).length,
    }),
    [all],
  )

  const years = useMemo(() => {
    const set = new Set<number>()
    for (const c of all.filter((x) => !isOpenStatus(clientStatus(x)))) {
      const s = yearOf(c.start_date)
      const e = yearOf(c.end_date) ?? (clientStatus(c) === 'concluido' ? null : yearOf(todayISO()))
      if (s && e) for (let y = s; y <= e; y++) set.add(y)
      else if (s) set.add(s)
      else if (e) set.add(e)
    }
    return Array.from(set).sort((a, b) => b - a)
  }, [all])

  const filtered = useMemo(() => {
    const y = year ? Number(year) : null
    return all
      // Arquivo: só obras concluídas/inativas ("Todas" = as duas); abertas ficam em /cliente
      .filter((c) => (tab === 'todas' ? !isOpenStatus(clientStatus(c)) : clientStatus(c) === tab))
      .filter((c) => {
        if (!y) return true
        const s = yearOf(c.start_date) ?? yearOf(c.end_date)
        const e = yearOf(c.end_date) ?? yearOf(todayISO())
        return s !== null && e !== null ? s <= y && y <= e : false
      })
      .filter((c) => matchesSearch(search, c.name, c.obra_name, c.cash_number, c.address, c.document))
      .sort(
        (a, b) =>
          (b.end_date ?? '').localeCompare(a.end_date ?? '') ||
          (b.start_date ?? '').localeCompare(a.start_date ?? '') ||
          a.name.localeCompare(b.name, 'pt-BR'),
      )
  }, [all, tab, year, search])

  const totals = useMemo(
    () =>
      filtered.reduce(
        (acc, c) => ({
          aportes: acc.aportes + c.total_entradas,
          gastos: acc.gastos + c.total_saidas,
          custo: acc.custo + (c.custo_total_obra ?? c.total_saidas),
          saldo: acc.saldo + c.saldo,
        }),
        { aportes: 0, gastos: 0, custo: 0, saldo: 0 },
      ),
    [filtered],
  )

  const maxDays = useMemo(
    () =>
      Math.max(
        1,
        ...filtered.map((c) => {
          const a = parseISODate(c.start_date)
          const b = parseISODate(c.end_date ?? todayISO())
          return a && b ? Math.max(differenceInCalendarDays(b, a), 0) : 0
        }),
      ),
    [filtered],
  )

  return (
    <div>
      <PageHeader
        breadcrumb={
          <Link to="/cliente" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft size={14} /> Clientes
          </Link>
        }
        title="Arquivo de obras"
        subtitle="Obras concluídas e inativas — histórico, linha do tempo e totais finais"
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          variant="accent"
          title={tab === 'concluido' ? 'Obras concluídas' : tab === 'inativo' ? 'Obras inativas' : 'Obras'}
          value={String(filtered.length)}
          icon={<Archive size={17} />}
          loading={clients.isLoading}
          hint={year ? `Com atividade em ${year}` : 'Na seleção atual'}
        />
        <KpiCard title="Aportes recebidos" value={totals.aportes} loading={clients.isLoading} hint="Entradas da caixinha" />
        <KpiCard
          title="Custo total"
          value={totals.custo}
          loading={clients.isLoading}
          hint={`Gastos da caixinha ${formatBRL(totals.gastos)} + custos J1`}
        />
        <KpiCard
          title="Saldo final"
          value={totals.saldo}
          tone={totals.saldo < 0 ? 'negative' : 'positive'}
          icon={<Wallet size={17} />}
          loading={clients.isLoading}
          hint="Soma dos saldos das caixinhas"
        />
      </div>

      <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SegmentedControl<Tab>
          label="Filtrar obras"
          size="md"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'concluido', label: `Concluídas (${counts.concluido})` },
            { value: 'inativo', label: `Inativas (${counts.inativo})` },
            { value: 'todas', label: `Todas (${counts.todas})` },
          ]}
        />
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input
            aria-label="Buscar obra"
            placeholder="Buscar por cliente, obra, caixa nº..."
            leftIcon={<Search size={16} />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            containerClassName="sm:w-72"
            className="rounded-full"
          />
          <Select
            aria-label="Filtrar por ano"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            placeholder="Todos os anos"
            options={years.map((y) => ({ value: String(y), label: String(y) }))}
            containerClassName="sm:w-44"
            className="rounded-full"
          />
        </div>
      </div>

      <div className="mt-4">
        {clients.isError ? (
          <Card>
            <QueryError error={clients.error} onRetry={() => void clients.refetch()} />
          </Card>
        ) : clients.isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Card key={i} className="h-[140px] animate-pulse" aria-hidden="true" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Archive size={22} />}
              title={tab === 'concluido' ? 'Nenhuma obra concluída' : tab === 'inativo' ? 'Nenhuma obra inativa' : 'Nenhuma obra'}
              description={
                search || year
                  ? 'Ajuste a busca ou o filtro de ano.'
                  : 'Ao concluir ou inativar uma obra (menu de status na lista de clientes) ela aparece aqui.'
              }
            />
          </Card>
        ) : (
          <ul className="space-y-3" aria-label="Obras">
            {filtered.map((c) => (
              <li key={c.id}>
                <ObraRow
                  client={c}
                  unit={c.business_unit_id ? unitById.get(c.business_unit_id) : undefined}
                  maxDays={maxDays}
                  onConclude={() => setConcluding(c)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConcludeObraDialog client={concluding} onClose={() => setConcluding(null)} />
    </div>
  )
}

function Money({ label, value, className }: { label: string; value: number; className?: string }) {
  return (
    <div className="min-w-0">
      <span className="block text-[11px] text-muted">{label}</span>
      <span className={cn('block whitespace-nowrap text-sm font-semibold tabular-nums', className)}>{formatBRL(value)}</span>
    </div>
  )
}

function ObraRow({
  client: c,
  unit,
  maxDays,
  onConclude,
}: {
  client: ClientView
  unit?: { name: string; color: string | null }
  maxDays: number
  onConclude: () => void
}) {
  const status = clientStatus(c)
  const end = c.end_date ?? (status === 'concluido' ? null : todayISO())
  const duration = durationLabel(c.start_date, end)
  const a = parseISODate(c.start_date)
  const b = parseISODate(end)
  const days = a && b ? Math.max(differenceInCalendarDays(b, a), 0) : 0
  const width = a && b ? Math.max((days / maxDays) * 100, 4) : 0
  const custo = c.custo_total_obra ?? c.total_saidas

  return (
    <Card className="!p-5">
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,4fr)_minmax(0,4fr)_minmax(0,7fr)_auto] xl:items-center">
        {/* identificação */}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[15px] font-medium text-fg" title={c.name}>
              {c.name}
            </h2>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted">
            {c.obra_name ? `Obra ${c.obra_name}` : c.address || 'Obra sem nome'}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <ObraStatusMenu client={c} onConclude={onConclude} />
            {c.cash_number && (
              <Badge variant="info" icon={<Hash size={11} aria-hidden="true" />}>
                Caixa {c.cash_number}
              </Badge>
            )}
            {unit && <UnitBadge unit={unit} />}
          </div>
        </div>

        {/* linha do tempo */}
        <div aria-label="Linha do tempo da obra">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>Início</span>
            <span>{status === 'concluido' ? 'Conclusão' : status === 'inativo' ? 'Inativa' : 'Hoje'}</span>
          </div>
          <div className="relative mt-1.5 h-2 rounded-full bg-hatch">
            {width > 0 && (
              <div
                className={cn('absolute inset-y-0 left-0 rounded-full', status === 'concluido' ? 'bg-white' : 'bg-brand')}
                style={{ width: `${width}%` }}
              />
            )}
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-xs tabular-nums">
            <span className="text-fg/90">{c.start_date ? formatDate(c.start_date) : '—'}</span>
            <span className="inline-flex items-center gap-1 text-muted">
              <CalendarRange size={12} aria-hidden="true" />
              {duration ?? 'sem datas'}
            </span>
            <span className="text-fg/90">
              {c.end_date ? (
                <span className="inline-flex items-center gap-1">
                  {status === 'concluido' && <CheckCircle2 size={12} className="text-positive" aria-hidden="true" />}
                  {formatDate(c.end_date)}
                </span>
              ) : (
                '—'
              )}
            </span>
          </div>
        </div>

        {/* totais finais */}
        <div className="grid grid-cols-2 gap-3 rounded-sub bg-subtle p-3 sm:grid-cols-4">
          <Money label="Aportes" value={c.total_entradas} className="text-positive" />
          <Money label="Gastos" value={c.total_saidas} className="text-negative" />
          <Money label="Custo total" value={custo} />
          <Money label="Saldo final" value={c.saldo} className={c.saldo < 0 ? 'text-negative' : 'text-fg'} />
        </div>

        {/* ações */}
        <div className="flex gap-2 xl:w-36 xl:flex-col">
          <Link
            to={`/cliente/${c.id}/caixa`}
            onClick={() => rememberClient(c.id)}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-white xl:flex-none px-4 text-sm font-medium text-ink transition-colors hover:bg-white/90"
          >
            <Wallet size={14} /> Caixa
          </Link>
          <Link
            to={`/cliente/${c.id}/orcamento`}
            onClick={() => rememberClient(c.id)}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border xl:flex-none border-edge px-4 text-sm font-medium text-fg transition-colors hover:bg-hover"
          >
            <ClipboardList size={14} /> Orçamento
          </Link>
        </div>
      </div>
    </Card>
  )
}
