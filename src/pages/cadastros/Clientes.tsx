import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Search, Trash2, UserRound, Wallet } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Modal,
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
import { rememberClient } from '@/components/layout/nav'
import { ClientFormModal } from '@/components/cliente/ClientFormModal'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { isObra, useClients, useInvalidateCliente } from '@/components/cliente/queries'
import { ConcludeObraDialog, ObraStatusMenu, clientStatus } from '@/components/cliente/status'
import { matchesSearch, normalizeText } from '@/components/cliente/utils'
import { FINANCE_KEYS } from '@/components/empresa/shared'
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

const RECEBER_SELECT =
  'id,client_id,customer,description,amount,due_date,received_date,received_amount,status,installment_number,installment_count,installment_group,business_unit_name'
interface ReceberRow {
  id: string
  client_id: string | null
  customer: string | null
  description: string
  amount: number
  due_date: string
  received_date: string | null
  received_amount: number | null
  status: string
  installment_number: number | null
  installment_count: number | null
  installment_group: string | null
  business_unit_name: string | null
}

/** Histórico do cliente no Contas a Receber: exatamente as contas que formam o saldo (todos os meses e unidades). */
function ReceberClienteModal({ client, rows, onClose }: { client: ClientView; rows: ReceberRow[]; onClose: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [excluindo, setExcluindo] = useState<ReceberRow | null>(null)
  const [busy, setBusy] = useState(false)
  // parcelamento incompleto: alguma parcela do mesmo parcelamento foi excluída (sobra das versões antigas)
  const porGrupo = new Map<string, number>()
  for (const r of rows) if (r.installment_group) porGrupo.set(r.installment_group, (porGrupo.get(r.installment_group) ?? 0) + 1)
  const incompleto = (r: ReceberRow) =>
    !!r.installment_group && (r.installment_count ?? 0) > (porGrupo.get(r.installment_group) ?? 0)
  const doGrupo = (r: ReceberRow) =>
    r.installment_group ? rows.filter((x) => x.installment_group === r.installment_group) : [r]
  async function excluir() {
    if (!excluindo) return
    setBusy(true)
    try {
      const q = supabase.from('accounts_receivable').delete()
      const { error } = excluindo.installment_group
        ? await q.eq('installment_group', excluindo.installment_group)
        : await q.eq('id', excluindo.id)
      if (error) throw error
      await Promise.all(FINANCE_KEYS.map((k) => qc.invalidateQueries({ queryKey: k })))
      toast.success(`${doGrupo(excluindo).length} conta(s) excluída(s).`)
      setExcluindo(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const recebido = rows.reduce((s, r) => s + (r.received_date ? Number(r.received_amount ?? r.amount) : 0), 0)
  const aberto = rows.reduce((s, r) => s + (r.received_date ? 0 : Number(r.amount)), 0)
  const fim = rows.reduce((m, r) => (r.due_date > m ? r.due_date : m), todayISO()).slice(0, 7)
  const link = `/empresa/contas-receber?${new URLSearchParams({ inicio: ALL_START, fim, busca: client.name })}`
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Contas a receber — ${client.name}`}
      description="Todas as contas deste cliente no Contas a Receber, de qualquer mês e unidade."
      footer={
        <>
          <Link to={link} className="mr-auto text-sm text-muted hover:text-fg">
            Abrir no Contas a Receber
          </Link>
          <Button onClick={onClose}>Fechar</Button>
        </>
      }
    >
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Nenhuma conta a receber para este cliente.</p>
      ) : (
        <Table aria-label="Contas a receber do cliente">
          <THead>
            <TR>
              <TH>Descrição</TH>
              <TH>Vencimento</TH>
              <TH>Unidade</TH>
              <TH>Situação</TH>
              <TH align="right">Valor</TH>
              <TH>
                <span className="sr-only">Ações</span>
              </TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id}>
                <TD>
                  {r.description}
                  {incompleto(r) && (
                    <span className="block text-xs text-yellow" data-testid="parcelamento-incompleto">
                      Parcelamento incompleto: {porGrupo.get(r.installment_group!)} de {r.installment_count} parcelas
                    </span>
                  )}
                </TD>
                <TD>{formatDate(r.due_date)}</TD>
                <TD>{r.business_unit_name ?? '—'}</TD>
                <TD>
                  <StatusBadge status={r.status} />
                </TD>
                <TD numeric>{formatBRL(r.received_date ? Number(r.received_amount ?? r.amount) : Number(r.amount))}</TD>
                <TD align="right">
                  <IconButton
                    size="sm"
                    label={`Excluir ${r.description}`}
                    icon={<Trash2 size={14} />}
                    className="hover:border-negative/50 hover:text-negative"
                    onClick={() => setExcluindo(r)}
                  />
                </TD>
              </TR>
            ))}
          </TBody>
          <TFoot>
            <TR>
              <TD colSpan={4}>Recebido {formatBRL(recebido)} · Em aberto</TD>
              <TD numeric>{formatBRL(aberto)}</TD>
              <TD />
            </TR>
          </TFoot>
        </Table>
      )}
      <ConfirmDialog
        open={!!excluindo}
        onClose={() => setExcluindo(null)}
        onConfirm={excluir}
        loading={busy}
        title="Excluir conta a receber"
        confirmLabel={excluindo && doGrupo(excluindo).length > 1 ? `Excluir ${doGrupo(excluindo).length} parcelas` : 'Excluir'}
        message={
          excluindo && (
            <>
              {doGrupo(excluindo).length > 1 ? 'Serão excluídas as parcelas deste parcelamento: ' : 'Será excluída: '}
              <strong className="text-fg">
                {doGrupo(excluindo)
                  .map((x) => `${x.description} (${formatDate(x.due_date)})`)
                  .join(', ')}
              </strong>
              . Esta ação não pode ser desfeita.
            </>
          )
        }
      />
    </Modal>
  )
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
  const receivables = useTable<ReceberRow>('accounts_receivable_view', {
    key: ['accounts_receivable_view', 'por-cliente'],
    select: RECEBER_SELECT,
    order: [{ column: 'due_date' }, { column: 'description' }],
  })
  const [vendo, setVendo] = useState<ClientView | null>(null)
  const receberByClient = useMemo(() => {
    const byName = new Map<string, string>()
    for (const c of clients.data ?? []) if (!byName.has(normalizeText(c.name))) byName.set(normalizeText(c.name), c.id)
    const m = new Map<
      string,
      { total: number; recebido: number; aberto: number; vencido: number; ultimo: string; rows: ReceberRow[] }
    >()
    for (const r of receivables.data ?? []) {
      const id = r.client_id ?? byName.get(normalizeText(r.customer))
      if (!id) continue
      const cur = m.get(id) ?? { total: 0, recebido: 0, aberto: 0, vencido: 0, ultimo: '', rows: [] }
      cur.rows.push(r)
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
                              <button
                                type="button"
                                onClick={() => setVendo(c)}
                                title="Ver as contas a receber deste cliente"
                                className={cn('font-semibold hover:underline', rc.vencido > 0 ? 'text-negative' : 'text-fg')}
                              >
                                {formatBRL(rc.aberto)}
                              </button>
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
      {vendo && (
        <ReceberClienteModal
          client={vendo}
          rows={receberByClient.get(vendo.id)?.rows ?? []}
          onClose={() => setVendo(null)}
        />
      )}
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
