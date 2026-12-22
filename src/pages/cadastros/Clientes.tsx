import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Pencil, Plus, Search, Trash2, UserRound, Wallet } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  PageHeader,
  PageSpinner,
  Select,
  Table,
  TBody,
  TD,
  TEmpty,
  TH,
  THead,
  TR,
  useToast,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { rememberClient } from '@/components/layout/nav'
import { ClientFormModal } from '@/components/cliente/ClientFormModal'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { isObra, useClients, useInvalidateCliente } from '@/components/cliente/queries'
import { ConcludeObraDialog, ObraStatusMenu, clientStatus } from '@/components/cliente/status'
import { matchesSearch, normalizeText } from '@/components/cliente/utils'
import { UnitBadge } from '@/components/cadastros/UnitBadge'
import { useBusinessUnits } from '@/components/cadastros/queries'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { ALL_START } from '@/hooks/usePeriod'
import { useTable } from '@/hooks/useSupabaseQuery'
import { getErrorMessage, supabase } from '@/lib/supabase'
import {
  CLIENT_KIND_LABEL,
  CLIENT_STATUS_LABEL,
  type ClientKind,
  type ClientStatus,
  type ClientView,
} from '@/lib/types'

type StatusFilter = 'todos' | ClientStatus

/** Contas a Receber do cliente: todo o histórico até a última parcela, buscando pelo nome. */
function receberLink(name: string, ultimo: string) {
  const hoje = todayISO().slice(0, 7)
  const fim = ultimo && ultimo.slice(0, 7) > hoje ? ultimo.slice(0, 7) : hoje
  return `/empresa/contas-receber?${new URLSearchParams({ inicio: ALL_START, fim, busca: name })}`
}

export default function CadastroClientes() {
  const toast = useToast()
  const clients = useClients()
  const units = useBusinessUnits()
  const invalidate = useInvalidateCliente()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>('todos')
  const [unit, setUnit] = useState('')
  const [kind, setKind] = useState<'' | ClientKind>('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ClientView | null>(null)
  const [deleting, setDeleting] = useState<ClientView | null>(null)
  const [busy, setBusy] = useState(false)
  const [concluding, setConcluding] = useState<ClientView | null>(null)

  // saldo do cliente = Contas a Receber (vinculado pelo cliente/obra ou pelo nome do cliente)
  const receivables = useTable<{
    client_id: string | null
    customer: string | null
    amount: number
    received_date: string | null
    due_date: string
    received_amount: number | null
    status: string
  }>('accounts_receivable_view', {
    key: ['accounts_receivable_view', 'por-cliente'],
    select: 'client_id,customer,amount,due_date,received_date,received_amount,status',
  })
  const receberByClient = useMemo(() => {
    const byName = new Map<string, string>()
    for (const c of clients.data ?? []) if (!byName.has(normalizeText(c.name))) byName.set(normalizeText(c.name), c.id)
    const m = new Map<string, { total: number; recebido: number; aberto: number; vencido: number; ultimo: string }>()
    for (const r of receivables.data ?? []) {
      const id = r.client_id ?? byName.get(normalizeText(r.customer))
      if (!id) continue
      const cur = m.get(id) ?? { total: 0, recebido: 0, aberto: 0, vencido: 0, ultimo: '' }
      if (r.due_date > cur.ultimo) cur.ultimo = r.due_date
      const amount = Number(r.amount)
      cur.total += amount
      if (r.received_date) cur.recebido += Number(r.received_amount ?? amount)
      else {
        cur.aberto += amount
        if (r.status === 'vencido') cur.vencido += amount
      }
      m.set(id, cur)
    }
    return m
  }, [receivables.data, clients.data])

  const unitById = useMemo(() => new Map((units.data ?? []).map((u) => [u.id, u])), [units.data])
  const all = useMemo(() => clients.data ?? [], [clients.data])
  const counts = useMemo(() => {
    const m: Record<StatusFilter, number> = {
      todos: all.length,
      ativo: 0,
      em_andamento: 0,
      concluido: 0,
      inativo: 0,
    }
    for (const c of all) m[clientStatus(c)]++
    return m
  }, [all])

  const filtered = useMemo(
    () =>
      all
        .filter((c) => status === 'todos' || clientStatus(c) === status)
        .filter((c) => !kind || (c.kind ?? 'obra') === kind)
        .filter((c) => !unit || (unit === '-' ? !c.business_unit_id : c.business_unit_id === unit))
        .filter((c) =>
          matchesSearch(search, c.name, c.obra_name, c.cash_number, c.document, c.email, c.phone, c.address),
        ),
    [all, status, unit, search, kind],
  )

  function openNew() {
    setEditing(null)
    setFormOpen(true)
  }

  async function handleDelete() {
    if (!deleting) return
    setBusy(true)
    try {
      const { error } = await supabase.from('clients').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Cliente excluído.')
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
        title="Clientes"
        subtitle="Clientes de projeto (J1 Arquitetura) e de obra (J1 Engenharia, com Caixa da Obra)"
        actions={
          <Button icon={<Plus size={16} />} onClick={openNew}>
            Novo cliente
          </Button>
        }
      />

      <Card>
        <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <SegmentedControl<StatusFilter>
            label="Filtrar por status"
            value={status}
            onChange={setStatus}
            className="flex-wrap"
            options={(['todos', 'ativo', 'em_andamento', 'concluido', 'inativo'] as StatusFilter[]).map((s) => ({
              value: s,
              label: `${s === 'todos' ? 'Todos' : CLIENT_STATUS_LABEL[s]} (${counts[s]})`,
            }))}
          />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Input
              aria-label="Buscar cliente"
              placeholder="Buscar por nome, obra, documento..."
              leftIcon={<Search size={16} />}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              containerClassName="sm:w-72"
              className="rounded-full"
            />
            <Select
              aria-label="Filtrar por tipo"
              value={kind}
              onChange={(e) => setKind(e.target.value as '' | ClientKind)}
              placeholder="Projetos e obras"
              options={[
                { value: 'projeto', label: 'Projetos' },
                { value: 'obra', label: 'Obras' },
              ]}
              containerClassName="sm:w-44"
              className="rounded-full"
            />
            {(units.data?.length ?? 0) > 0 && (
              <Select
                aria-label="Filtrar por unidade"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="Todas as unidades"
                options={[
                  ...(units.data ?? []).map((u) => ({
                    value: u.id,
                    label: u.name,
                  })),
                  { value: '-', label: 'Sem unidade' },
                ]}
                containerClassName="sm:w-52"
                className="rounded-full"
              />
            )}
          </div>
        </div>

        {clients.isError ? (
          <QueryError error={clients.error} onRetry={() => void clients.refetch()} />
        ) : clients.isLoading ? (
          <PageSpinner />
        ) : all.length === 0 ? (
          <EmptyState
            icon={<UserRound size={22} />}
            title="Nenhum cliente cadastrado"
            description="Cadastre clientes e obras para controlar caixa, orçamento e custos."
            action={
              <Button icon={<Plus size={16} />} onClick={openNew}>
                Novo cliente
              </Button>
            }
          />
        ) : (
          <Table aria-label="Clientes">
            <THead>
              <tr>
                <TH>Cliente</TH>
                <TH>Tipo</TH>
                <TH>Obra / projeto</TH>
                <TH>Caixa Nº</TH>
                <TH>Início</TH>
                <TH>Status</TH>
                <TH>Unidade</TH>
                <TH>Contato</TH>
                <TH align="right" title="Saldo a receber no Contas a Receber">
                  Saldo a receber
                </TH>
                <TH align="right">
                  <span className="sr-only">Ações</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {filtered.length === 0 ? (
                <TEmpty colSpan={10}>Nenhum cliente corresponde aos filtros.</TEmpty>
              ) : (
                filtered.map((c) => {
                  const u = c.business_unit_id ? unitById.get(c.business_unit_id) : undefined
                  const obra = isObra(c)
                  return (
                    <TR key={c.id}>
                      <TD className="min-w-[180px]">
                        <span className="font-medium">{c.name}</span>
                        {c.document && (
                          <span className="mt-0.5 block text-xs tabular-nums text-muted">{c.document}</span>
                        )}
                      </TD>
                      <TD>
                        <Badge variant={obra ? 'comprado' : 'warning'}>{CLIENT_KIND_LABEL[c.kind ?? 'obra']}</Badge>
                      </TD>
                      <TD className="min-w-[120px]">
                        {c.obra_name || <span className="text-muted">—</span>}
                        {c.address && (
                          <span className="mt-0.5 block max-w-[220px] truncate text-xs text-muted">{c.address}</span>
                        )}
                      </TD>
                      <TD className="whitespace-nowrap tabular-nums">
                        {c.cash_number || <span className="text-muted">—</span>}
                      </TD>
                      <TD className="whitespace-nowrap tabular-nums">
                        {c.start_date ? formatDate(c.start_date) : <span className="text-muted">—</span>}
                        {c.end_date && <span className="block text-xs text-muted">até {formatDate(c.end_date)}</span>}
                      </TD>
                      <TD>
                        <ObraStatusMenu client={c} onConclude={() => setConcluding(c)} />
                      </TD>
                      <TD>{u ? <UnitBadge unit={u} /> : <span className="text-muted">—</span>}</TD>
                      <TD className="whitespace-nowrap text-xs">
                        {c.phone && <span className="block tabular-nums">{c.phone}</span>}
                        {c.email && <span className="block text-muted">{c.email}</span>}
                        {!c.phone && !c.email && <span className="text-muted">—</span>}
                      </TD>
                      <TD numeric data-testid="saldo-receber">
                        {(() => {
                          const rc = receberByClient.get(c.id)
                          if (!rc) return <span className="text-muted">—</span>
                          return (
                            <>
                              <Link
                                to={receberLink(c.name, rc.ultimo)}
                                title="Ver as contas a receber deste cliente"
                                className={cn('font-semibold hover:underline', rc.vencido > 0 ? 'text-negative' : 'text-fg')}
                              >
                                {formatBRL(rc.aberto)}
                              </Link>
                              <span className="block text-xs font-normal text-muted">
                                recebido {formatBRL(rc.recebido)} de {formatBRL(rc.total)}
                              </span>
                              {rc.vencido > 0 && (
                                <span className="block text-xs font-normal text-negative">vencido {formatBRL(rc.vencido)}</span>
                              )}
                            </>
                          )
                        })()}
                      </TD>
                      <TD align="right" className="whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {obra && (
                            <Link
                              to={`/cliente/${c.id}/caixa`}
                              onClick={() => rememberClient(c.id)}
                              aria-label={`Caixa de ${c.name}`}
                              title="Abrir caixa"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-edge text-fg transition-colors hover:bg-hover"
                            >
                              <Wallet size={14} />
                            </Link>
                          )}
                          <IconButton
                            size="sm"
                            label={`Editar ${c.name}`}
                            icon={<Pencil size={14} />}
                            onClick={() => {
                              setEditing(c)
                              setFormOpen(true)
                            }}
                          />
                          <IconButton
                            size="sm"
                            label={`Excluir ${c.name}`}
                            icon={<Trash2 size={14} />}
                            onClick={() => setDeleting(c)}
                            className="hover:border-negative/50 hover:text-negative"
                          />
                        </div>
                      </TD>
                    </TR>
                  )
                })
              )}
            </TBody>
          </Table>
        )}
      </Card>

      <ClientFormModal open={formOpen} onClose={() => setFormOpen(false)} client={editing} />
      <ConcludeObraDialog client={concluding} onClose={() => setConcluding(null)} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={busy}
        title="Excluir cliente"
        confirmLabel="Excluir cliente"
        message={
          <div className="space-y-2">
            <p>
              Tem certeza que deseja excluir <strong className="text-fg">{deleting?.name}</strong>?
            </p>
            <p className="rounded-sub border border-negative/30 bg-negative-soft px-3 py-2 text-negative">
              Todo o <strong>caixa</strong> e o <strong>orçamento</strong> deste cliente também serão apagados. Para
              manter o histórico, conclua ou inative a obra.
            </p>
          </div>
        }
      />
    </div>
  )
}
