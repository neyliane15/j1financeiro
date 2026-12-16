import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BadgeCheck, ChevronDown } from 'lucide-react'
import { cn } from '@/components/ui/cn'
import { StarRating } from '@/components/ui/StarRating'
import { Field, controlClass } from '@/components/ui/Field'
import { matchesSearch, normalizeText } from '@/components/cliente/utils'
import { PARTY_TYPE_LABEL, type Party, type PartyType } from '@/lib/types'
import { usePartiesOf } from './queries'

export interface PartyValue {
  /** cadastro vinculado (null = texto livre) */
  partyId: string | null
  /** nome exibido / texto livre (preenche supplier/customer) */
  name: string
}

export interface PartyComboboxProps {
  value: PartyValue
  onChange: (v: PartyValue) => void
  /** tipos de cadastro sugeridos (default: todos) */
  types?: PartyType[]
  label?: ReactNode
  placeholder?: string
  error?: string | null
  hint?: ReactNode
  required?: boolean
  disabled?: boolean
  containerClassName?: string
  /** sugestões extras de texto livre (ex.: favorecidos já usados) */
  freeSuggestions?: string[]
  maxLength?: number
  id?: string
  autoFocus?: boolean
  /** etiqueta das sugestões livres (default "já usado") */
  freeTag?: string | ((name: string) => string)
}

/**
 * Combobox de cadastros (fornecedores, colaboradores, prestadores) que também aceita texto livre.
 * Escolher um cadastro preenche { partyId, name }; digitar um nome que não existe mantém partyId = null.
 * Ao sair do campo, se o texto for exatamente o nome de um cadastro, vincula-o automaticamente.
 */
export function PartyCombobox({
  value,
  onChange,
  types,
  label,
  placeholder = 'Digite para buscar ou escreva livremente',
  error,
  hint,
  required,
  disabled,
  containerClassName,
  freeSuggestions,
  maxLength = 160,
  id,
  autoFocus,
  freeTag = 'já usado',
}: PartyComboboxProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const listId = `${inputId}-list`
  const parties = usePartiesOf(types)
  /** types = [] => sem cadastros, só nomes livres (ex.: clientes no Contas a Receber) */
  const freeOnly = Array.isArray(types) && types.length === 0
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)

  const all = useMemo(() => (parties.data ?? []).filter((p) => p.active || p.id === value.partyId), [parties.data, value.partyId])

  type Option = { kind: 'party'; party: Party } | { kind: 'free'; name: string }
  const options: Option[] = useMemo(() => {
    const q = value.partyId ? '' : value.name
    // ranking: melhor avaliados primeiro
    const ps = all
      .filter((p) => matchesSearch(q, p.name, p.document, p.role))
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.name.localeCompare(b.name, 'pt-BR'))
      .slice(0, 30)
    const names = new Set(all.map((p) => normalizeText(p.name)))
    const free = (freeSuggestions ?? [])
      .filter((n) => n && !names.has(normalizeText(n)) && matchesSearch(q, n))
      .slice(0, 8)
    return [...ps.map((party) => ({ kind: 'party' as const, party })), ...free.map((name) => ({ kind: 'free' as const, name }))]
  }, [all, value.name, value.partyId, freeSuggestions])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  useEffect(() => setActive(0), [value.name])

  const linked = value.partyId ? all.find((p) => p.id === value.partyId) : undefined

  function choose(o: Option) {
    if (o.kind === 'party') onChange({ partyId: o.party.id, name: o.party.name })
    else onChange({ partyId: null, name: o.name })
    setOpen(false)
  }

  function onBlur() {
    if (value.partyId || !value.name.trim()) return
    const exact = all.find((p) => normalizeText(p.name) === normalizeText(value.name))
    if (exact) onChange({ partyId: exact.id, name: exact.name })
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((a) => Math.min(a + 1, Math.max(options.length - 1, 0)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter' && open && options[active]) {
      e.preventDefault()
      choose(options[active])
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <Field label={label} error={error} hint={hint} htmlFor={inputId} required={required} className={containerClassName}>
      <div ref={wrapRef} className="relative">
        <input
          id={inputId}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-invalid={!!error}
          autoComplete="off"
          autoFocus={autoFocus}
          disabled={disabled}
          maxLength={maxLength}
          placeholder={placeholder}
          value={value.name}
          onChange={(e) => {
            onChange({ partyId: null, name: e.target.value })
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          className={cn(controlClass(error), 'h-11 pr-24')}
        />
        <div className="pointer-events-none absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
          {linked && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand"
              title={`Vinculado ao cadastro (${PARTY_TYPE_LABEL[linked.type]})`}
            >
              <BadgeCheck size={12} aria-hidden="true" /> Cadastro
            </span>
          )}
          <ChevronDown size={16} className="text-muted" aria-hidden="true" />
        </div>
        {open && !disabled && (
          <ul
            id={listId}
            role="listbox"
            className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-[14px] border border-edge bg-canvas p-1 shadow-pop"
          >
            {options.length === 0 ? (
              <li className="px-3 py-2 text-xs text-muted">
                {freeOnly
                  ? value.name.trim()
                    ? 'Nenhum nome encontrado — será salvo como digitado.'
                    : 'Digite o nome.'
                  : parties.isLoading
                  ? 'Carregando cadastros…'
                  : value.name.trim()
                    ? 'Nenhum cadastro encontrado — será salvo como texto livre.'
                    : 'Nenhum cadastro. Crie em Cadastros.'}
              </li>
            ) : (
              options.map((o, i) => (
                <li
                  key={o.kind === 'party' ? o.party.id : `free-${o.name}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    choose(o)
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm',
                    i === active ? 'bg-hover text-fg' : 'text-fg/90',
                  )}
                >
                  {o.kind === 'party' ? (
                    <>
                      <span className="min-w-0 truncate">
                        {o.party.name}
                        {o.party.role && <span className="ml-2 text-xs text-muted">{o.party.role}</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted">
                        {!!o.party.rating && <StarRating value={o.party.rating} size={11} label={o.party.name} />}
                        {PARTY_TYPE_LABEL[o.party.type]}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 truncate">{o.name}</span>
                      <span className="shrink-0 text-[11px] text-muted">
                        {typeof freeTag === 'function' ? freeTag(o.name) : freeTag}
                      </span>
                    </>
                  )}
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </Field>
  )
}
