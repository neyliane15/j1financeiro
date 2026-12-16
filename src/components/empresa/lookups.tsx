import { useId, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { StarRating } from '@/components/ui/StarRating'
import { useToast } from '@/components/ui/Toast'
import { getErrorMessage, supabase } from '@/lib/supabase'
import { Field, controlClass } from '@/components/ui/Field'
import { Select } from '@/components/ui/Select'
import { cn } from '@/components/ui/cn'
import { PartyCombobox as CadPartyCombobox } from '@/components/cadastros/PartyCombobox'
import {
  useBankAccounts as useCadBankAccounts,
  useCostCenters as useCadCostCenters,
  useParties as useCadParties,
} from '@/components/cadastros/queries'
import { useBusinessUnit, useBusinessUnitsQuery } from '@/hooks/useBusinessUnit'
import { buildCategoryTree } from '@/lib/categories'
import type { BankAccount, Category, CostCenter, Party, PartyType } from '@/lib/types'

/**
 * Cadastros auxiliares da V2 (centros de custo, cadastros, contas bancárias) e os campos
 * de formulário correspondentes. Antes da migration 0005 as tabelas não existem:
 * as consultas devolvem [] e os campos ficam vazios (sem quebrar a tela).
 */
// Reaproveita os hooks de Cadastros (mesmas chaves ['cadastros', ...]: telas de cadastro invalidam aqui também)
function withIndex<T extends { id: string }>(q: { data?: T[] } & object) {
  const all = q.data ?? []
  return { ...q, all, byId: new Map(all.map((c) => [c.id, c])) }
}

export function useCostCenters() {
  const q = useCadCostCenters()
  return useMemo(() => withIndex<CostCenter>(q), [q])
}

export function useParties() {
  const q = useCadParties()
  return useMemo(() => withIndex<Party>(q), [q])
}

export function useBankAccounts() {
  const q = useCadBankAccounts()
  return useMemo(() => withIndex<BankAccount>(q), [q])
}

/** Chaves a invalidar quando cadastros auxiliares mudam. */
export const LOOKUP_KEYS = [['cadastros']]

// ---------------------------------------------------------------------------
// Campos
// ---------------------------------------------------------------------------

export function BusinessUnitSelect({
  value,
  onChange,
  error,
  required,
  className,
}: {
  value: string
  onChange: (id: string) => void
  error?: string
  required?: boolean
  className?: string
}) {
  const { units, allUnits } = useBusinessUnit()
  const opts = allUnits.filter((u) => u.active || u.id === value)
  if (!units.length && !value) return null
  return (
    <Select
      label="Unidade"
      required={required}
      containerClassName={className}
      value={value}
      error={error}
      onChange={(e) => onChange(e.target.value)}
      placeholder={required ? 'Selecione a unidade' : 'Sem unidade'}
      options={opts.map((u) => ({ value: u.id, label: u.active ? u.name : `${u.name} (inativa)` }))}
    />
  )
}

export function CostCenterSelect({
  value,
  onChange,
  className,
  label = 'Centro de custo',
  allowEmptyLabel = 'Sem centro de custo',
  hint,
  'aria-label': ariaLabel,
}: {
  value: string
  onChange: (id: string, center: CostCenter | null) => void
  className?: string
  label?: string | null
  allowEmptyLabel?: string
  hint?: string
  'aria-label'?: string
}) {
  const { all, byId } = useCostCenters()
  const visible = all.filter((c) => c.active || c.id === value)
  const empresa = visible.filter((c) => c.kind === 'empresa')
  const obras = visible.filter((c) => c.kind === 'obra')
  return (
    <Select
      label={label ?? undefined}
      aria-label={ariaLabel}
      containerClassName={className}
      value={value}
      hint={hint}
      onChange={(e) => onChange(e.target.value, byId.get(e.target.value) ?? null)}
    >
      <option value="">{allowEmptyLabel}</option>
      {empresa.length > 0 && (
        <optgroup label="Empresa">
          {empresa.map((c) => (
            <option key={c.id} value={c.id}>
              {c.active ? c.name : `${c.name} (inativo)`}
            </option>
          ))}
        </optgroup>
      )}
      {obras.length > 0 && (
        <optgroup label="Obras">
          {obras.map((c) => (
            <option key={c.id} value={c.id}>
              {c.active ? c.name : `${c.name} (inativo)`}
            </option>
          ))}
        </optgroup>
      )}
    </Select>
  )
}

export function BankAccountSelect({
  value,
  onChange,
  className,
  label = 'Conta bancária',
  hint,
  required,
  error,
}: {
  value: string
  onChange: (id: string) => void
  className?: string
  label?: string
  hint?: string
  required?: boolean
  error?: string
}) {
  const { all } = useBankAccounts()
  const opts = all.filter((a) => a.active || a.id === value)
  // empresa sem contas bancárias cadastradas: campo oculto
  if (!opts.length && !required) return null
  return (
    <Select
      label={label}
      required={required}
      error={error}
      containerClassName={className}
      value={value}
      hint={hint}
      onChange={(e) => onChange(e.target.value)}
      placeholder={required ? 'Selecione a conta' : 'Não informada'}
      options={opts.map((a) => ({
        value: a.id,
        label: `${a.name}${a.bank_name ? ` · ${a.bank_name}` : ''}${a.active ? '' : ' (inativa)'}`,
      }))}
    />
  )
}


/** Combobox de cadastro + texto livre (adaptador do componente de Cadastros). */
export function PartyCombobox({
  label,
  text,
  partyId,
  onChange,
  types = ['fornecedor', 'prestador', 'colaborador'],
  placeholder,
  className,
  freeSuggestions,
  freeTag,
}: {
  label: string
  text: string
  partyId: string | null
  onChange: (v: { text: string; partyId: string | null }) => void
  types?: PartyType[]
  placeholder?: string
  className?: string
  /** nomes livres sugeridos (além dos cadastros) */
  freeSuggestions?: string[]
  freeTag?: string | ((name: string) => string)
}) {
  return (
    <CadPartyCombobox
      label={label}
      value={{ partyId, name: text }}
      onChange={(v) => onChange({ text: v.name, partyId: v.partyId })}
      types={types}
      freeSuggestions={freeSuggestions}
      freeTag={freeTag}
      placeholder={placeholder}
      containerClassName={className}
    />
  )
}

/** Subcategoria livre com sugestões. */
export function SubcategoryInput({
  value,
  onChange,
  suggestions,
  className,
}: {
  value: string
  onChange: (v: string) => void
  suggestions: string[]
  className?: string
}) {
  const id = useId()
  return (
    <Field label="Subcategoria" htmlFor={id} className={className}>
      <input
        id={id}
        list={`${id}-dl`}
        value={value}
        maxLength={80}
        autoComplete="off"
        placeholder="Opcional"
        className={cn(controlClass(), 'h-11')}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={`${id}-dl`}>
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </Field>
  )
}

/** Bolinha + nome da unidade (para tabelas). */
export function UnitName({ id }: { id: string | null | undefined }) {
  const { data } = useBusinessUnitsQuery()
  const u = id ? data?.find((x) => x.id === id) : undefined
  if (!u) return <span className="whitespace-nowrap text-[13px] text-muted">{id ? '—' : 'Sem unidade'}</span>
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: u.color || '#009D71' }} />
      {u.name}
    </span>
  )
}


/**
 * Categoria + subcategoria do plano de contas. O valor é o id da subcategoria (ou da categoria,
 * quando ela não tem subcategorias / nenhuma foi escolhida). Categorias sem subcategorias
 * (ex.: Materiais, receitas) mostram o campo de subcategoria em texto livre, se `freeSubcategory`.
 */
export function CategoryPicker({
  categories,
  value,
  onChange,
  freeSubcategory,
  categoryHint,
  className,
  flat = false,
}: {
  categories: Category[]
  value: string
  onChange: (id: string) => void
  freeSubcategory?: { value: string; onChange: (v: string) => void; suggestions: string[] }
  categoryHint?: string
  className?: string
  /** só as categorias principais; a subcategoria é sempre a lista de sugestões (texto livre) */
  flat?: boolean
}) {
  const visible = useMemo(() => categories.filter((c) => c.active !== false || c.id === value), [categories, value])
  const tree = useMemo(() => buildCategoryTree(visible), [visible])
  const root = tree.rootOf(value)
  const group = root ? tree.groups.find((g) => g.category.id === root.id) : undefined
  const childId = value && root && value !== root.id ? value : ''
  return (
    <>
      <Select
        label="Categoria"
        containerClassName={className}
        value={root?.id ?? ''}
        hint={categoryHint}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Sem categoria"
        options={tree.groups.map((g) => ({ value: g.category.id, label: g.category.name }))}
      />
      {!flat && group && group.children.length > 0 ? (
        <Select
          label="Subcategoria"
          value={childId}
          onChange={(e) => onChange(e.target.value || group.category.id)}
          placeholder="Selecione a subcategoria"
          options={group.children.map((c) => ({ value: c.id, label: c.name }))}
        />
      ) : freeSubcategory ? (
        <SubcategoryInput
          value={freeSubcategory.value}
          onChange={freeSubcategory.onChange}
          suggestions={freeSubcategory.suggestions}
        />
      ) : null}
    </>
  )
}

/** Filtro de categoria para listas: categorias com as subcategorias indentadas. */
export function CategoryFilterOptions({ categories }: { categories: Category[] }) {
  const tree = useMemo(() => buildCategoryTree(categories), [categories])
  return (
    <>
      {tree.groups.map((g) =>
        g.children.length ? (
          <optgroup key={g.category.id} label={g.category.name}>
            <option value={g.category.id}>{`${g.category.name} (todas)`}</option>
            {g.children.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        ) : (
          <option key={g.category.id} value={g.category.id}>
            {g.category.name}
          </option>
        ),
      )}
    </>
  )
}

const normName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

/**
 * Estrelas do fornecedor numa linha de lista (Contas a Pagar, Orçamento):
 * acha o cadastro pelo vínculo ou pelo nome e deixa avaliar ali mesmo.
 */
export function PartyStars({ partyId, name }: { partyId?: string | null; name?: string | null }) {
  const parties = useParties()
  const toast = useToast()
  const qc = useQueryClient()
  const [saving, setSaving] = useState(false)
  const party = useMemo(() => {
    if (partyId) {
      const p = parties.byId.get(partyId)
      if (p) return p
    }
    const n = normName(name ?? '')
    return n ? parties.all.find((p) => normName(p.name) === n) : undefined
  }, [partyId, name, parties.byId, parties.all])
  if (!party) return null
  async function rate(v: number | null) {
    if (!party || saving) return
    setSaving(true)
    const { error } = await supabase.from('parties').update({ rating: v }).eq('id', party.id)
    setSaving(false)
    if (error) {
      toast.error(
        /rating/.test(error.message)
          ? 'Rode no Supabase o SQL atualizar_avaliacao_fornecedores.sql para salvar as estrelas.'
          : getErrorMessage(error),
      )
      return
    }
    await qc.invalidateQueries({ queryKey: ['cadastros'] })
    toast.success(v ? `"${party.name}" avaliado com ${v} estrela${v > 1 ? 's' : ''}.` : `Avaliação de "${party.name}" removida.`)
  }
  return (
    <span className="mt-0.5 block">
      <StarRating value={party.rating} size={13} label={`Avaliação de ${party.name}`} onChange={(v) => void rate(v)} />
    </span>
  )
}
