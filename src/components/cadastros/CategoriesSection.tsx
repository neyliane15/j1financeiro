import { Fragment, useLayoutEffect, useState, type FormEvent } from 'react'
import { ChevronRight, CirclePause, FolderTree, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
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
  PageSpinner,
  Select,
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
import { FINANCE_KEYS, useCategories } from '@/components/empresa/shared'
import { unwrap, useActiveCompanyId, useInvalidatingMutation } from '@/hooks/useSupabaseQuery'
import { getErrorMessage, supabase } from '@/lib/supabase'
import { CATEGORY_TYPE_LABEL, DRE_GROUP_LABEL, DRE_GROUP_ORDER, type Category, type CategoryType, type DreGroup } from '@/lib/types'

const KEYS = [['categories'], ...FINANCE_KEYS]

type Editing =
  | { mode: 'new-category' }
  | { mode: 'new-sub'; parent: Category }
  | { mode: 'edit'; category: Category; parent?: Category }

/**
 * Plano de contas (Configurações → Categorias): categorias com subcategorias, tipo e linha da DRE.
 * Usado em Contas a Pagar/Receber, lançamentos avulsos, DRE e Fluxo de Caixa.
 */
export function CategoriesSection() {
  const toast = useToast()
  const categories = useCategories()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<Category | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [showInactive, setShowInactive] = useState(false)

  const mut = useInvalidatingMutation(
    async (fn: () => Promise<unknown>) => fn(),
    KEYS,
  )

  async function toggleActive(c: Category) {
    try {
      await mut.mutateAsync(async () =>
        unwrap(await supabase.from('categories').update({ active: c.active === false }).eq('id', c.id)),
      )
      toast.success(c.active === false ? `"${c.name}" reativada.` : `"${c.name}" desativada.`)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  async function handleDelete() {
    if (!deleting) return
    try {
      await mut.mutateAsync(async () => unwrap(await supabase.from('categories').delete().eq('id', deleting.id)))
      toast.success(`"${deleting.name}" excluída.`)
      setDeleting(null)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  if (categories.isLoading) return <PageSpinner />
  if (categories.isError)
    return (
      <Card>
        <QueryError error={categories.error} onRetry={() => void categories.refetch()} />
      </Card>
    )

  const groups = categories.tree.groups.filter((g) => showInactive || g.category.active !== false)
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const actions = (c: Category, parent?: Category) => (
    <div className="inline-flex items-center gap-1">
      {!parent && (
        <IconButton
          size="sm"
          label={`Nova subcategoria em ${c.name}`}
          icon={<Plus size={14} />}
          onClick={() => setEditing({ mode: 'new-sub', parent: c })}
        />
      )}
      <IconButton size="sm" label={`Editar ${c.name}`} icon={<Pencil size={14} />} onClick={() => setEditing({ mode: 'edit', category: c, parent })} />
      <IconButton
        size="sm"
        label={c.active === false ? `Reativar ${c.name}` : `Desativar ${c.name}`}
        icon={c.active === false ? <RotateCcw size={14} /> : <CirclePause size={14} />}
        onClick={() => void toggleActive(c)}
      />
      <IconButton
        size="sm"
        label={`Excluir ${c.name}`}
        icon={<Trash2 size={14} />}
        onClick={() => setDeleting(c)}
        className="hover:border-negative/50 hover:text-negative"
      />
    </div>
  )

  return (
    <Card>
      <CardHeader
        title="Categorias e subcategorias"
        subtitle="Plano de contas usado em Contas a Pagar/Receber, DRE e Fluxo de Caixa"
        actions={
          <>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              Mostrar desativadas
            </label>
            <Button size="sm" icon={<Plus size={15} />} onClick={() => setEditing({ mode: 'new-category' })}>
              Nova categoria
            </Button>
          </>
        }
      />
      {groups.length === 0 ? (
        <EmptyState icon={<FolderTree size={22} />} title="Nenhuma categoria" />
      ) : (
        <Table aria-label="Plano de contas">
          <THead>
            <tr>
              <TH>Categoria</TH>
              <TH>Tipo</TH>
              <TH>Linha da DRE</TH>
              <TH align="right">
                <span className="sr-only">Ações</span>
              </TH>
            </tr>
          </THead>
          <TBody>
            {groups.map(({ category: c, children }) => {
              const kids = children.filter((k) => showInactive || k.active !== false)
              const isOpen = open.has(c.id)
              return (
                <Fragment key={c.id}>
                  <TR className={cn(c.active === false && 'opacity-60')}>
                    <TD className="whitespace-nowrap">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggle(c.id)}
                        className="inline-flex items-center gap-1.5 font-medium text-fg hover:text-white"
                      >
                        <ChevronRight
                          size={14}
                          className={cn('text-muted transition-transform', isOpen && 'rotate-90', !kids.length && 'invisible')}
                        />
                        {c.code && <span className="tabular-nums text-muted">{c.code}</span>}
                        {c.name}
                        {kids.length > 0 && <span className="text-xs font-normal text-muted">({kids.length})</span>}
                      </button>
                      {c.active === false && (
                        <Badge variant="neutral" className="ml-2">
                          Desativada
                        </Badge>
                      )}
                    </TD>
                    <TD>{CATEGORY_TYPE_LABEL[c.type]}</TD>
                    <TD className="whitespace-nowrap text-muted">{DRE_GROUP_LABEL[c.dre_group]}</TD>
                    <TD align="right">{actions(c)}</TD>
                  </TR>
                  {isOpen &&
                    kids.map((k) => (
                      <TR key={k.id} className={cn('text-[13px]', k.active === false && 'opacity-60')}>
                        <TD className="whitespace-nowrap pl-12">
                          {k.code && <span className="mr-1.5 tabular-nums text-muted">{k.code}</span>}
                          {k.name}
                          {k.active === false && (
                            <Badge variant="neutral" className="ml-2">
                              Desativada
                            </Badge>
                          )}
                        </TD>
                        <TD className="text-muted">{CATEGORY_TYPE_LABEL[k.type]}</TD>
                        <TD className={cn('whitespace-nowrap', k.dre_group === c.dre_group ? 'text-muted' : 'text-yellow')}>
                          {DRE_GROUP_LABEL[k.dre_group]}
                        </TD>
                        <TD align="right">{actions(k, c)}</TD>
                      </TR>
                    ))}
                </Fragment>
              )
            })}
          </TBody>
        </Table>
      )}

      <CategoryModal editing={editing} onClose={() => setEditing(null)} />

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={mut.isPending}
        title="Excluir categoria"
        confirmLabel="Excluir"
        message={
          deleting && (
            <div className="space-y-2">
              <p>
                Excluir <strong className="text-fg">{deleting.name}</strong>
                {deleting.parent_id ? '' : ' e as subcategorias dela'}?
              </p>
              <p>
                Os lançamentos que usam essa categoria ficam <strong className="text-fg">sem categoria</strong>. Para só
                esconder das listas, prefira <strong className="text-fg">desativar</strong>.
              </p>
            </div>
          )
        }
      />
    </Card>
  )
}

function CategoryModal({ editing, onClose }: { editing: Editing | null; onClose: () => void }) {
  const toast = useToast()
  const companyId = useActiveCompanyId()
  const [name, setName] = useState('')
  const [type, setType] = useState<CategoryType>('despesa')
  const [group, setGroup] = useState<DreGroup>('despesas_operacionais')
  const [error, setError] = useState<string | undefined>()
  const mut = useInvalidatingMutation(async (fn: () => Promise<unknown>) => fn(), KEYS)

  const isSub = editing?.mode === 'new-sub' || (editing?.mode === 'edit' && !!editing.parent)
  const parent = editing?.mode === 'new-sub' ? editing.parent : editing?.mode === 'edit' ? editing.parent : undefined

  useLayoutEffect(() => {
    if (!editing) return
    setError(undefined)
    if (editing.mode === 'edit') {
      setName(editing.category.name)
      setType(editing.category.type)
      setGroup(editing.category.dre_group)
    } else {
      setName('')
      setType(parent?.type ?? 'despesa')
      setGroup(parent?.dre_group ?? 'despesas_operacionais')
    }
  }, [editing, parent])

  async function submit(ev: FormEvent) {
    ev.preventDefault()
    if (!name.trim()) {
      setError('Informe o nome.')
      return
    }
    if (!editing || !companyId) return
    const base = { name: name.trim(), dre_group: group, ...(isSub ? {} : { type }) }
    try {
      await mut.mutateAsync(async () => {
        if (editing.mode === 'edit') {
          unwrap(await supabase.from('categories').update(base).eq('id', editing.category.id))
        } else {
          unwrap(
            await supabase.from('categories').insert({
              ...base,
              type: parent?.type ?? type,
              company_id: companyId,
              parent_id: parent?.id ?? null,
              sort_order: parent ? 99 : 90,
            }),
          )
        }
      })
      toast.success(editing.mode === 'edit' ? 'Categoria atualizada.' : isSub ? 'Subcategoria criada.' : 'Categoria criada.')
      onClose()
    } catch (e) {
      const msg = getErrorMessage(e)
      setError(/duplicate|unique/i.test(msg) ? 'Já existe uma categoria com esse nome aqui.' : msg)
    }
  }

  const title =
    editing?.mode === 'new-category'
      ? 'Nova categoria'
      : editing?.mode === 'new-sub'
        ? `Nova subcategoria em ${editing.parent.name}`
        : isSub
          ? 'Editar subcategoria'
          : 'Editar categoria'

  return (
    <Modal
      open={!!editing}
      onClose={mut.isPending ? () => {} : onClose}
      size="sm"
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form="category-form" loading={mut.isPending}>
            Salvar
          </Button>
        </>
      }
    >
      <form id="category-form" noValidate onSubmit={submit} className="space-y-4">
        <Input
          label="Nome"
          required
          autoFocus
          maxLength={80}
          value={name}
          error={error}
          onChange={(e) => {
            setName(e.target.value)
            setError(undefined)
          }}
        />
        {!isSub && (
          <Select
            label="Tipo"
            value={type}
            onChange={(e) => setType(e.target.value as CategoryType)}
            options={[
              { value: 'despesa', label: 'Despesa' },
              { value: 'receita', label: 'Receita' },
            ]}
          />
        )}
        <Select
          label="Linha da DRE"
          value={group}
          hint={isSub ? `Padrão: a mesma da categoria (${parent ? DRE_GROUP_LABEL[parent.dre_group] : ''}).` : undefined}
          onChange={(e) => setGroup(e.target.value as DreGroup)}
          options={DRE_GROUP_ORDER.map((g) => ({ value: g, label: DRE_GROUP_LABEL[g] }))}
        />
      </form>
    </Modal>
  )
}
