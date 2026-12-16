import { useMemo, useState } from 'react'
import { CirclePause, Pencil, Plus, RotateCcw, Search, Trash2, Users } from 'lucide-react'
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
  PageSpinner,
  Select,
  StarRating,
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
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { matchesSearch } from '@/components/cliente/utils'
import { formatBRL } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { Party, PartyType } from '@/lib/types'
import { PartyFormModal, ROLE_LABEL } from './PartyFormModal'
import { useInvalidateCadastros, usePaidByParty, usePartiesOf } from './queries'

type ActiveFilter = 'ativos' | 'inativos' | 'todos'
type SortBy = 'ranking' | 'pago' | 'nome'

export interface PartiesPageProps {
  type: PartyType
  title: string
  subtitle: string
  /** rótulo plural minúsculo (ex.: "fornecedores") */
  plural: string
  newLabel: string
}

/** Lista CRUD de cadastros (fornecedores, colaboradores, prestadores) com total pago no ano. */
export function PartiesPage({ type, title, subtitle, plural, newLabel }: PartiesPageProps) {
  const toast = useToast()
  const parties = usePartiesOf(type)
  const thisYear = new Date().getFullYear()
  const [year, setYear] = useState(thisYear)
  const paid = usePaidByParty(year)
  const invalidate = useInvalidateCadastros()
  const [search, setSearch] = useState('')
  const [active, setActive] = useState<ActiveFilter>('ativos')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Party | null>(null)
  const [deleting, setDeleting] = useState<Party | null>(null)
  const [busy, setBusy] = useState(false)
  const [sortBy, setSortBy] = useState<SortBy>('ranking')

  const all = useMemo(() => parties.data ?? [], [parties.data])
  const paidMap = paid.data
  const filtered = useMemo(
    () =>
      all
        .filter((p) => active === 'todos' || (active === 'ativos' ? p.active : !p.active))
        .filter((p) => matchesSearch(search, p.name, p.document, p.role, p.email, p.phone, p.pix_key, p.notes))
        .sort((a, b) => {
          const byName = a.name.localeCompare(b.name, 'pt-BR')
          const byPaid = (paidMap?.get(b.id)?.total ?? 0) - (paidMap?.get(a.id)?.total ?? 0)
          if (sortBy === 'nome') return byName
          if (sortBy === 'pago') return byPaid || byName
          // ranking: mais estrelas primeiro; empate => quem recebeu mais no ano
          return (b.rating ?? 0) - (a.rating ?? 0) || byPaid || byName
        }),
    [all, active, search, paidMap, sortBy],
  )

  const kpis = useMemo(() => {
    let total = 0
    let top: { name: string; total: number } | null = null
    for (const p of all) {
      const t = paidMap?.get(p.id)?.total ?? 0
      total += t
      if (t > 0 && (!top || t > top.total)) top = { name: p.name, total: t }
    }
    return { ativos: all.filter((p) => p.active).length, total, top }
  }, [all, paidMap])
  const filteredPaid = filtered.reduce((s, p) => s + (paidMap?.get(p.id)?.total ?? 0), 0)

  const years = Array.from({ length: 6 }, (_, i) => thisYear - i)
  const roleLabel = ROLE_LABEL[type].label

  function openNew() {
    setEditing(null)
    setFormOpen(true)
  }

  async function rate(p: Party, rating: number | null) {
    try {
      const { error } = await supabase.from('parties').update({ rating }).eq('id', p.id)
      if (error) throw error
      await invalidate()
      toast.success(rating ? `"${p.name}" avaliado com ${rating} estrela${rating > 1 ? 's' : ''}.` : `Avaliação de "${p.name}" removida.`)
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  async function toggleActive(p: Party) {
    try {
      const { error } = await supabase.from('parties').update({ active: !p.active }).eq('id', p.id)
      if (error) throw error
      await invalidate()
      toast.success(p.active ? `"${p.name}" inativado.` : `"${p.name}" reativado.`)
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  async function handleDelete() {
    if (!deleting) return
    setBusy(true)
    try {
      const { error } = await supabase.from('parties').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Cadastro excluído.')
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
        title={title}
        subtitle={subtitle}
        actions={
          <Button icon={<Plus size={16} />} onClick={openNew}>
            {newLabel}
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard
          title={`${title} ativos`}
          value={String(kpis.ativos)}
          icon={<Users size={17} />}
          loading={parties.isLoading}
          hint={`${all.length} cadastrado(s) no total`}
        />
        <KpiCard
          variant="accent"
          title={`Total pago em ${year}`}
          value={kpis.total}
          loading={paid.isLoading}
          hint="Contas a pagar pagas vinculadas ao cadastro"
        />
        <KpiCard
          title="Maior pagamento no ano"
          value={kpis.top ? kpis.top.total : 0}
          loading={paid.isLoading}
          hint={kpis.top ? kpis.top.name : 'Nenhum pagamento no ano'}
        />
      </div>

      <Card className="mt-5">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <SegmentedControl<ActiveFilter>
            label="Filtrar por situação"
            value={active}
            onChange={setActive}
            options={[
              { value: 'ativos', label: 'Ativos' },
              { value: 'inativos', label: 'Inativos' },
              { value: 'todos', label: 'Todos' },
            ]}
          />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Input
              aria-label={`Buscar ${plural}`}
              placeholder={`Buscar por nome, documento, ${roleLabel.toLowerCase()}...`}
              leftIcon={<Search size={16} />}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              containerClassName="sm:w-80"
              className="rounded-full"
            />
            <Select
              aria-label="Ordenar"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortBy)}
              options={[
                { value: 'ranking', label: 'Ranking (estrelas)' },
                { value: 'pago', label: 'Mais pagos no ano' },
                { value: 'nome', label: 'Nome (A–Z)' },
              ]}
              containerClassName="sm:w-48"
              className="rounded-full"
            />
            <Select
              aria-label="Ano dos pagamentos"
              value={String(year)}
              onChange={(e) => setYear(Number(e.target.value))}
              options={years.map((y) => ({ value: String(y), label: `Pagos em ${y}` }))}
              containerClassName="sm:w-44"
              className="rounded-full"
            />
          </div>
        </div>

        {parties.isError ? (
          <QueryError error={parties.error} onRetry={() => void parties.refetch()} />
        ) : parties.isLoading ? (
          <PageSpinner />
        ) : all.length === 0 ? (
          <EmptyState
            icon={<Users size={22} />}
            title={`Nenhum ${newLabel.replace(/^Novo /, '').toLowerCase()} cadastrado`}
            description="Os cadastros aparecem como sugestão nas contas a pagar, no caixa da obra e no orçamento."
            action={
              <Button icon={<Plus size={16} />} onClick={openNew}>
                {newLabel}
              </Button>
            }
          />
        ) : (
          <Table aria-label={title}>
            <THead>
              <tr>
                <TH>Nome</TH>
                <TH>Avaliação</TH>
                <TH>{roleLabel}</TH>
                <TH>Contato</TH>
                <TH>Dados bancários</TH>
                <TH>Situação</TH>
                <TH align="right">Pago em {year}</TH>
                <TH align="right">
                  <span className="sr-only">Ações</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {filtered.length === 0 ? (
                <TEmpty colSpan={8}>Nenhum cadastro corresponde aos filtros.</TEmpty>
              ) : (
                filtered.map((p) => {
                  const pd = paidMap?.get(p.id)
                  return (
                    <TR key={p.id} className={cn(!p.active && 'text-muted')}>
                      <TD className="min-w-[180px]">
                        <span className="font-medium">{p.name}</span>
                        {p.document && <span className="mt-0.5 block text-xs tabular-nums text-muted">{p.document}</span>}
                        {p.notes && <span className="mt-0.5 block max-w-[260px] truncate text-xs text-muted">{p.notes}</span>}
                      </TD>
                      <TD className="whitespace-nowrap">
                        <StarRating value={p.rating} onChange={(v) => void rate(p, v)} label={`Avaliação de ${p.name}`} />
                      </TD>
                      <TD className="whitespace-nowrap">{p.role || <span className="text-muted">—</span>}</TD>
                      <TD className="whitespace-nowrap text-xs">
                        {p.phone && <span className="block tabular-nums">{p.phone}</span>}
                        {p.email && <span className="block text-muted">{p.email}</span>}
                        {!p.phone && !p.email && <span className="text-muted">—</span>}
                      </TD>
                      <TD className="text-xs">
                        {p.pix_key && (
                          <span className="block">
                            <span className="text-muted">PIX</span> {p.pix_key}
                          </span>
                        )}
                        {(p.bank_name || p.agency || p.account_number) && (
                          <span className="block text-muted">
                            {[p.bank_name, p.agency && `ag. ${p.agency}`, p.account_number && `cc ${p.account_number}`]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                        {!p.pix_key && !p.bank_name && !p.agency && !p.account_number && <span className="text-muted">—</span>}
                      </TD>
                      <TD>
                        <Badge variant={p.active ? 'success' : 'neutral'}>{p.active ? 'Ativo' : 'Inativo'}</Badge>
                      </TD>
                      <TD numeric>
                        <span className={cn('font-semibold', pd?.total ? 'text-fg' : 'text-muted')}>
                          {formatBRL(pd?.total ?? 0)}
                        </span>
                        {pd && <span className="block text-xs text-muted">{pd.count} pagamento(s)</span>}
                      </TD>
                      <TD align="right" className="whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <IconButton
                            size="sm"
                            label={`Editar ${p.name}`}
                            icon={<Pencil size={14} />}
                            onClick={() => {
                              setEditing(p)
                              setFormOpen(true)
                            }}
                          />
                          <IconButton
                            size="sm"
                            label={p.active ? `Inativar ${p.name}` : `Reativar ${p.name}`}
                            icon={p.active ? <CirclePause size={14} /> : <RotateCcw size={14} />}
                            onClick={() => void toggleActive(p)}
                          />
                          <IconButton
                            size="sm"
                            label={`Excluir ${p.name}`}
                            icon={<Trash2 size={14} />}
                            onClick={() => setDeleting(p)}
                            className="hover:border-negative/50 hover:text-negative"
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
                  <TD colSpan={6} className="text-muted">
                    {filtered.length} cadastro(s)
                  </TD>
                  <TD numeric>{formatBRL(filteredPaid)}</TD>
                  <TD />
                </tr>
              </TFoot>
            )}
          </Table>
        )}
      </Card>

      <PartyFormModal open={formOpen} onClose={() => setFormOpen(false)} type={type} party={editing} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={busy}
        title="Excluir cadastro"
        confirmLabel="Excluir"
        message={
          <div className="space-y-2">
            <p>
              Excluir <strong className="text-fg">{deleting?.name}</strong>?
            </p>
            <p>
              Contas e lançamentos vinculados continuam com o nome em texto, mas perdem o vínculo com o cadastro. Para
              manter o histórico, prefira <strong className="text-fg">inativar</strong>.
            </p>
          </div>
        }
      />
    </div>
  )
}
