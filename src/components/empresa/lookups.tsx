import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { Field, controlClass } from '@/components/ui/Field'
import { Select } from '@/components/ui/Select'
import { cn } from '@/components/ui/cn'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { useBusinessUnit, useBusinessUnitsQuery } from '@/hooks/useBusinessUnit'
import type { BankAccount, CostCenter, Party, PartyType } from '@/lib/types'

/**
 * Cadastros auxiliares da V2 (centros de custo, cadastros, contas bancárias) e os campos
 * de formulário correspondentes. Antes da migration 0005 as tabelas não existem:
 * as consultas devolvem [] e os campos ficam vazios (sem quebrar a tela).
 */
function useCompanyLookup<T>(table: string, order = 'name') {
  const { activeCompanyId } = useAuth()
  return useQuery({
    queryKey: [table, 'lookup', { companyId: activeCompanyId }],
    enabled: !!activeCompanyId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from(table).select('*').eq('company_id', activeCompanyId!).order(order)
      if (error) return [] as T[]
      return (data ?? []) as T[]
    },
  })
}

export function useCostCenters() {
  const q = useCompanyLookup<CostCenter>('cost_centers')
  const all = useMemo(() => q.data ?? [], [q.data])
  const byId = useMemo(() => new Map(all.map((c) => [c.id, c])), [all])
  return { ...q, all, byId }
}

export function useParties() {
  const q = useCompanyLookup<Party>('parties')
  const all = useMemo(() => q.data ?? [], [q.data])
  const byId = useMemo(() => new Map(all.map((c) => [c.id, c])), [all])
  return { ...q, all, byId }
}

export function useBankAccounts() {
  const q = useCompanyLookup<BankAccount>('bank_accounts')
  const all = useMemo(() => q.data ?? [], [q.data])
  const byId = useMemo(() => new Map(all.map((c) => [c.id, c])), [all])
  return { ...q, all, byId }
}

/** Chaves a invalidar quando cadastros auxiliares mudam. */
export const LOOKUP_KEYS = [['cost_centers'], ['parties'], ['bank_accounts'], ['business_units']]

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

export const PARTY_TYPE_LABEL: Record<PartyType, string> = {
  fornecedor: 'Fornecedor',
  prestador: 'Prestador',
  colaborador: 'Colaborador',
}

/**
 * Combobox de cadastro (fornecedor/prestador/colaborador) + texto livre.
 * Ao escolher um cadastro preenche o texto e o party_id; ao digitar livremente, party_id = null
 * (se o texto digitado for exatamente o nome de um cadastro, ele é vinculado ao sair do campo).
 */
export function PartyCombobox({
  label,
  text,
  partyId,
  onChange,
  types = ['fornecedor', 'prestador', 'colaborador'],
  placeholder,
  className,
}: {
  label: string
  text: string
  partyId: string | null
  onChange: (v: { text: string; partyId: string | null }) => void
  types?: PartyType[]
  placeholder?: string
  className?: string
}) {
  const { all } = useParties()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const id = useId()
  const listId = `${id}-list`
  const wrapRef = useRef<HTMLDivElement>(null)

  const options = useMemo(() => {
    const q = text.trim().toLowerCase()
    return all
      .filter((p) => p.active && types.includes(p.type))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.document ?? '').includes(q))
      .slice(0, 8)
  }, [all, text, types])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const linked = partyId ? all.find((p) => p.id === partyId) : undefined

  function choose(p: Party) {
    onChange({ text: p.name, partyId: p.id })
    setOpen(false)
  }

  return (
    <Field
      label={label}
      htmlFor={id}
      className={className}
      hint={
        linked ? (
          <span className="inline-flex items-center gap-1 text-brand">
            <Check size={12} /> Cadastro vinculado ({PARTY_TYPE_LABEL[linked.type]})
          </span>
        ) : all.length > 0 ? (
          'Escolha um cadastro ou digite um nome livre.'
        ) : undefined
      }
    >
      <div ref={wrapRef} className="relative">
        <input
          id={id}
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          value={text}
          placeholder={placeholder}
          className={cn(controlClass(), 'h-11')}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange({ text: e.target.value, partyId: null })
            setOpen(true)
            setActive(0)
          }}
          onBlur={() => {
            if (!partyId) {
              const exact = all.find(
                (p) => p.active && types.includes(p.type) && p.name.toLowerCase() === text.trim().toLowerCase(),
              )
              if (exact && text.trim()) onChange({ text: exact.name, partyId: exact.id })
            }
          }}
          onKeyDown={(e) => {
            if (!open || options.length === 0) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((a) => Math.min(a + 1, options.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => Math.max(a - 1, 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              choose(options[active] ?? options[0])
            } else if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
            }
          }}
        />
        {open && options.length > 0 && (
          <ul
            id={listId}
            role="listbox"
            className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-[14px] border border-edge bg-canvas p-1 shadow-pop"
          >
            {options.map((p, i) => (
              <li
                key={p.id}
                role="option"
                aria-selected={p.id === partyId}
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(p)
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  'flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm',
                  i === active ? 'bg-hover text-white' : 'text-fg',
                )}
              >
                <span className="truncate">{p.name}</span>
                <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-muted">
                  {PARTY_TYPE_LABEL[p.type]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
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
  if (!u) return <span className="text-muted">—</span>
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: u.color || '#009D71' }} />
      {u.name}
    </span>
  )
}

