import { useMemo, useState, type FormEvent, useLayoutEffect } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Building, CirclePause, Layers, Pencil, Plus, RotateCcw, Tags, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Modal,
  PageHeader,
  PageSpinner,
  Select,
  Switch,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  useToast,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { useClients } from '@/components/cliente/queries'
import { UnitBadge } from '@/components/cadastros/UnitBadge'
import { CategoriesSection } from '@/components/cadastros/CategoriesSection'
import {
  useBusinessUnits,
  useCostCenters,
  useInvalidateCadastros,
} from '@/components/cadastros/queries'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { BusinessUnit, CostCenter } from '@/lib/types'

type Tab = 'unidades' | 'centros' | 'categorias'
const TABS: Tab[] = ['unidades', 'centros', 'categorias']

const orNull = (s: string) => (s.trim() ? s.trim() : null)
const UNIT_COLORS = ['#009D71', '#FFC72C', '#3DDC84', '#4EA8FF', '#B07CFF', '#FF8A3D', '#FF5A4E', '#FFFFFF']

export default function Configuracoes() {
  const [params, setParams] = useSearchParams()
  const tab = (TABS.includes(params.get('aba') as Tab) ? params.get('aba') : 'unidades') as Tab
  // As contas bancárias ganharam cadastro próprio (Cadastros → Bancos).
  if (params.get('aba') === 'bancos') return <Navigate to="/cadastros/bancos" replace />
  return (
    <div>
      <PageHeader
        title="Configurações"
        subtitle="Unidades de negócio, centros de custo e categorias da empresa (contas bancárias ficam em Cadastros → Bancos)"
        actions={
          <SegmentedControl<Tab>
            label="Seção de configurações"
            size="md"
            value={tab}
            onChange={(v) => {
              const p = new URLSearchParams(params)
              p.set('aba', v)
              setParams(p, { replace: true })
            }}
            options={[
              { value: 'unidades', label: 'Unidades de negócio' },
              { value: 'centros', label: 'Centros de custo' },
              { value: 'categorias', label: 'Categorias' },
            ]}
          />
        }
      />
      {tab === 'unidades' ? <UnitsSection /> : tab === 'centros' ? <CentersSection /> : <CategoriesSection />}
    </div>
  )
}

// ---------------------------------------------------------------- Unidades
function UnitsSection() {
  const toast = useToast()
  const units = useBusinessUnits()
  const clients = useClients()
  const invalidate = useInvalidateCadastros()
  const [editing, setEditing] = useState<BusinessUnit | null>(null)
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState<BusinessUnit | null>(null)
  const [busy, setBusy] = useState(false)
  const obrasByUnit = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of clients.data ?? []) if (c.business_unit_id) m.set(c.business_unit_id, (m.get(c.business_unit_id) ?? 0) + 1)
    return m
  }, [clients.data])

  async function toggle(u: BusinessUnit) {
    try {
      const { error } = await supabase.from('business_units').update({ active: !u.active }).eq('id', u.id)
      if (error) throw error
      await invalidate()
      toast.success(u.active ? 'Unidade inativada.' : 'Unidade reativada.')
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  async function remove() {
    if (!deleting) return
    setBusy(true)
    try {
      const { error } = await supabase.from('business_units').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Unidade excluída.')
      setDeleting(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const list = units.data ?? []
  return (
    <Card>
      <CardHeader
        title="Unidades de negócio"
        subtitle="Separação gerencial dentro da mesma empresa (ex.: J1 Engenharia = Projetos, J1 Arquitetura = Obras)"
        actions={
          <Button
            icon={<Plus size={16} />}
            onClick={() => {
              setEditing(null)
              setOpen(true)
            }}
          >
            Nova unidade
          </Button>
        }
      />
      {units.isError ? (
        <QueryError error={units.error} onRetry={() => void units.refetch()} />
      ) : units.isLoading ? (
        <PageSpinner />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Layers size={22} />}
          title="Nenhuma unidade cadastrada"
          description="Crie, por exemplo, “J1 Engenharia” (Projetos) e “J1 Arquitetura” (Obras) para filtrar relatórios por unidade."
        />
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((u) => (
            <li key={u.id}>
              <Card variant="subtle" className={cn('flex h-full items-start gap-3', !u.active && 'opacity-60')}>
                <span
                  className="mt-0.5 h-10 w-10 shrink-0 rounded-full border border-white/10"
                  style={{ backgroundColor: u.color || '#009D71' }}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-[15px] font-medium">{u.name}</h3>
                    {!u.active && <Badge variant="neutral">Inativa</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted">{u.description || 'Sem descrição'}</p>
                  <p className="mt-2 text-xs text-muted">{obrasByUnit.get(u.id) ?? 0} obra(s)/cliente(s)</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <IconButton
                    size="sm"
                    label={`Editar ${u.name}`}
                    icon={<Pencil size={14} />}
                    onClick={() => {
                      setEditing(u)
                      setOpen(true)
                    }}
                  />
                  <IconButton
                    size="sm"
                    label={u.active ? `Inativar ${u.name}` : `Reativar ${u.name}`}
                    icon={u.active ? <CirclePause size={14} /> : <RotateCcw size={14} />}
                    onClick={() => void toggle(u)}
                  />
                  <IconButton
                    size="sm"
                    label={`Excluir ${u.name}`}
                    icon={<Trash2 size={14} />}
                    onClick={() => setDeleting(u)}
                    className="hover:border-negative/50 hover:text-negative"
                  />
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <UnitModal open={open} onClose={() => setOpen(false)} unit={editing} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        loading={busy}
        title="Excluir unidade"
        confirmLabel="Excluir"
        message={
          <p>
            Excluir <strong className="text-fg">{deleting?.name}</strong>? Contas, lançamentos e obras dessa unidade ficam
            sem unidade. Para manter o histórico, prefira inativar.
          </p>
        }
      />
    </Card>
  )
}

function UnitModal({ open, onClose, unit }: { open: boolean; onClose: () => void; unit: BusinessUnit | null }) {
  const toast = useToast()
  const { activeCompanyId } = useAuth()
  const invalidate = useInvalidateCadastros()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState('#009D71')
  const [active, setActive] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setName(unit?.name ?? '')
    setDescription(unit?.description ?? '')
    setColor(unit?.color || '#009D71')
    setActive(unit?.active ?? true)
    setError(null)
  }, [open, unit])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError('Informe o nome da unidade.')
    setSaving(true)
    const payload = { name: name.trim(), description: orNull(description), color, active }
    try {
      unwrap(
        unit
          ? await supabase.from('business_units').update(payload).eq('id', unit.id).select('id').single()
          : await supabase
              .from('business_units')
              .insert({ ...payload, company_id: activeCompanyId })
              .select('id')
              .single(),
      )
      await invalidate()
      toast.success(unit ? 'Unidade atualizada.' : 'Unidade criada.')
      onClose()
    } catch (err) {
      const msg = getErrorMessage(err)
      toast.error(/duplicate|unique/i.test(msg) ? 'Já existe uma unidade com esse nome.' : msg)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={unit ? 'Editar unidade de negócio' : 'Nova unidade de negócio'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="unit-form" loading={saving}>
            {unit ? 'Salvar alterações' : 'Criar unidade'}
          </Button>
        </>
      }
    >
      <form id="unit-form" onSubmit={submit} noValidate className="grid gap-4">
        <Input
          label="Nome"
          required
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          error={error}
          maxLength={80}
          placeholder="Ex.: J1 Arquitetura"
        />
        <Input
          label="Descrição"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={160}
          placeholder="Ex.: Obras"
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted">Cor</span>
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Cor da unidade">
            {UNIT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color.toLowerCase() === c.toLowerCase()}
                aria-label={c}
                onClick={() => setColor(c)}
                className={cn(
                  'h-8 w-8 rounded-full border-2 transition-transform hover:scale-105',
                  color.toLowerCase() === c.toLowerCase() ? 'border-white' : 'border-transparent',
                )}
                style={{ backgroundColor: c }}
              />
            ))}
            <label className="ml-1 inline-flex items-center gap-2 text-xs text-muted">
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-8 w-10 cursor-pointer rounded border border-edge bg-transparent"
                aria-label="Cor personalizada"
              />
              Outra
            </label>
            <UnitBadge unit={{ name: name || 'Prévia', color }} className="ml-auto text-fg" />
          </div>
        </div>
        <Switch checked={active} onChange={setActive} label="Unidade ativa" />
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------- Centros de custo
function CentersSection() {
  const toast = useToast()
  const centers = useCostCenters()
  const units = useBusinessUnits()
  const clients = useClients()
  const invalidate = useInvalidateCadastros()
  const [editing, setEditing] = useState<CostCenter | null>(null)
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState<CostCenter | null>(null)
  const [busy, setBusy] = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const unitById = useMemo(() => new Map((units.data ?? []).map((u) => [u.id, u])), [units.data])
  const clientById = useMemo(() => new Map((clients.data ?? []).map((c) => [c.id, c])), [clients.data])

  const list = (centers.data ?? []).filter((c) => showInactive || c.active)
  const empresa = list.filter((c) => c.kind === 'empresa')
  const obra = list.filter((c) => c.kind === 'obra')
  const inactiveCount = (centers.data ?? []).filter((c) => !c.active).length

  async function toggle(c: CostCenter) {
    try {
      const { error } = await supabase.from('cost_centers').update({ active: !c.active }).eq('id', c.id)
      if (error) throw error
      await invalidate()
      toast.success(c.active ? 'Centro de custo inativado.' : 'Centro de custo reativado.')
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  async function remove() {
    if (!deleting) return
    setBusy(true)
    try {
      const { error } = await supabase.from('cost_centers').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Centro de custo excluído.')
      setDeleting(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const row = (c: CostCenter) => {
    const u = c.business_unit_id ? unitById.get(c.business_unit_id) : undefined
    const cl = c.client_id ? clientById.get(c.client_id) : undefined
    return (
      <TR key={c.id} className={cn(!c.active && 'text-muted')}>
        <TD className="font-medium">{c.name}</TD>
        <TD className="text-xs">
          {c.kind === 'obra' ? cl ? `${cl.name}${cl.obra_name ? ` — ${cl.obra_name}` : ''}` : <span className="text-muted">Cliente removido</span> : '—'}
        </TD>
        <TD>{u ? <UnitBadge unit={u} /> : <span className="text-muted">—</span>}</TD>
        <TD>
          <Badge variant={c.active ? 'success' : 'neutral'}>{c.active ? 'Ativo' : 'Inativo'}</Badge>
        </TD>
        <TD align="right" className="whitespace-nowrap">
          <div className="inline-flex items-center gap-1">
            <IconButton
              size="sm"
              label={c.kind === 'obra' ? `Renomear ${c.name}` : `Editar ${c.name}`}
              icon={<Pencil size={14} />}
              onClick={() => {
                setEditing(c)
                setOpen(true)
              }}
            />
            <IconButton
              size="sm"
              label={c.active ? `Inativar ${c.name}` : `Reativar ${c.name}`}
              icon={c.active ? <CirclePause size={14} /> : <RotateCcw size={14} />}
              onClick={() => void toggle(c)}
            />
            {c.kind === 'empresa' && (
              <IconButton
                size="sm"
                label={`Excluir ${c.name}`}
                icon={<Trash2 size={14} />}
                onClick={() => setDeleting(c)}
                className="hover:border-negative/50 hover:text-negative"
              />
            )}
          </div>
        </TD>
      </TR>
    )
  }

  const head = (second: string) => (
    <THead>
      <tr>
        <TH>Nome</TH>
        <TH>{second}</TH>
        <TH>Unidade</TH>
        <TH>Situação</TH>
        <TH align="right">
          <span className="sr-only">Ações</span>
        </TH>
      </tr>
    </THead>
  )

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="Centros de custo da empresa"
          subtitle="Custos administrativos/gerais (ex.: Administrativo, Comercial)"
          actions={
            <>
              {inactiveCount > 0 && (
                <Switch checked={showInactive} onChange={setShowInactive} label={`Mostrar inativos (${inactiveCount})`} />
              )}
              <Button
                icon={<Plus size={16} />}
                onClick={() => {
                  setEditing(null)
                  setOpen(true)
                }}
              >
                Novo centro de custo
              </Button>
            </>
          }
        />
        {centers.isError ? (
          <QueryError error={centers.error} onRetry={() => void centers.refetch()} />
        ) : centers.isLoading ? (
          <PageSpinner />
        ) : empresa.length === 0 ? (
          <EmptyState icon={<Building size={22} />} title="Nenhum centro de custo da empresa" />
        ) : (
          <Table aria-label="Centros de custo da empresa">
            {head('Obra')}
            <TBody>{empresa.map(row)}</TBody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Centros de custo de obras"
          subtitle="Criados automaticamente para cada cliente/obra — use-os em Contas a Pagar para alocar custos J1 na obra (mão de obra, terceirizados). Só é possível renomear ou inativar."
        />
        {centers.isLoading ? (
          <PageSpinner />
        ) : obra.length === 0 ? (
          <EmptyState icon={<Tags size={22} />} title="Nenhum centro de custo de obra" description="Cadastre um cliente para criar o centro de custo da obra." />
        ) : (
          <Table aria-label="Centros de custo de obras">
            {head('Cliente / obra')}
            <TBody>{obra.map(row)}</TBody>
          </Table>
        )}
      </Card>

      <CenterModal open={open} onClose={() => setOpen(false)} center={editing} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        loading={busy}
        title="Excluir centro de custo"
        confirmLabel="Excluir"
        message={
          <p>
            Excluir <strong className="text-fg">{deleting?.name}</strong>? Contas e lançamentos vinculados ficam sem centro
            de custo. Para manter o histórico, prefira inativar.
          </p>
        }
      />
    </div>
  )
}

function CenterModal({ open, onClose, center }: { open: boolean; onClose: () => void; center: CostCenter | null }) {
  const toast = useToast()
  const { activeCompanyId } = useAuth()
  const units = useBusinessUnits()
  const invalidate = useInvalidateCadastros()
  const [name, setName] = useState('')
  const [unit, setUnit] = useState('')
  const [active, setActive] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const isObra = center?.kind === 'obra'

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setName(center?.name ?? '')
    setUnit(center?.business_unit_id ?? '')
    setActive(center?.active ?? true)
    setError(null)
  }, [open, center])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError('Informe o nome.')
    setSaving(true)
    const payload = isObra
      ? { name: name.trim(), active }
      : { name: name.trim(), business_unit_id: unit || null, active }
    try {
      unwrap(
        center
          ? await supabase.from('cost_centers').update(payload).eq('id', center.id).select('id').single()
          : await supabase
              .from('cost_centers')
              .insert({ ...payload, kind: 'empresa', company_id: activeCompanyId })
              .select('id')
              .single(),
      )
      await invalidate()
      toast.success(center ? 'Centro de custo atualizado.' : 'Centro de custo criado.')
      onClose()
    } catch (err) {
      const msg = getErrorMessage(err)
      toast.error(/duplicate|unique/i.test(msg) ? 'Já existe um centro de custo com esse nome.' : msg)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={center ? (isObra ? 'Renomear centro de custo da obra' : 'Editar centro de custo') : 'Novo centro de custo'}
      description={isObra ? 'Centro de custo criado automaticamente para a obra.' : 'Centro de custo da empresa.'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="center-form" loading={saving}>
            {center ? 'Salvar alterações' : 'Criar'}
          </Button>
        </>
      }
    >
      <form id="center-form" onSubmit={submit} noValidate className="grid gap-4">
        <Input
          label="Nome"
          required
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          error={error}
          maxLength={120}
          placeholder="Ex.: Administrativo"
        />
        {!isObra && (
          <Select
            label="Unidade de negócio"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder="Todas / nenhuma"
            options={(units.data ?? []).filter((u) => u.active || u.id === unit).map((u) => ({ value: u.id, label: u.name }))}
          />
        )}
        <Switch checked={active} onChange={setActive} label="Centro de custo ativo" />
        {isObra && (
          <p className="rounded-sub bg-subtle px-3 py-2 text-xs text-muted">
            Centros de custo de obra são criados e vinculados ao cliente automaticamente; não é possível excluí-los.
          </p>
        )}
      </form>
    </Modal>
  )
}
