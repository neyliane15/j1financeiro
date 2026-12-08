import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Building2, Check, ChevronDown, Search } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { cn } from '@/components/ui/cn'
import { forgetClient } from './nav'

const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Seletor da empresa ativa (somente admin): pílula escura "Visualizando: <empresa>"
 * com dropdown pesquisável de TODAS as empresas (inativas marcadas).
 * `variant="drawer"` ocupa a largura toda (menu mobile).
 */
export function CompanySwitcher({ variant = 'topbar', className }: { variant?: 'topbar' | 'drawer'; className?: string }) {
  const { isAdmin, companies, company, setActiveCompany } = useAuth()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (!open) setQ('')
  }, [open])

  const filtered = useMemo(
    () => companies.filter((c) => norm(`${c.name} ${c.document ?? ''}`).includes(norm(q.trim()))),
    [companies, q],
  )

  if (!isAdmin) return null

  function choose(id: string) {
    setOpen(false)
    if (id === company?.id) return
    setActiveCompany(id)
    // o cliente aberto/lembrado pertence à empresa anterior
    forgetClient()
    if (/^\/cliente\/[^/]+\//.test(location.pathname)) navigate('/cliente')
  }

  const drawer = variant === 'drawer'

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={company ? `Empresa visualizada: ${company.name}. Trocar empresa` : 'Selecionar empresa'}
        className={cn(
          'flex h-11 items-center gap-2 rounded-full border border-edge bg-card pl-1.5 pr-3 text-left transition-colors hover:bg-hover',
          drawer ? 'w-full' : 'max-w-[300px]',
        )}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-orange-soft text-orange">
          <Building2 size={16} />
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block text-[11px] text-muted">Visualizando:</span>
          <span className="block truncate text-[13px] font-medium text-fg" data-testid="active-company-name">
            {company?.name ?? 'Nenhuma empresa'}
          </span>
        </span>
        <ChevronDown size={15} className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div
          className={cn(
            'absolute top-full z-40 mt-2 rounded-[18px] border border-edge bg-canvas p-2 shadow-pop animate-pop-in',
            drawer ? 'left-0 right-0' : 'right-0 w-80',
          )}
        >
          <label className="relative mb-2 block">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && filtered[0] && choose(filtered[0].id)}
              placeholder="Buscar empresa"
              aria-label="Buscar empresa"
              className="h-10 w-full rounded-full border border-edge bg-subtle pl-9 pr-4 text-sm text-fg placeholder:text-muted focus:border-orange focus:outline-none"
            />
          </label>
          <ul role="listbox" aria-label="Empresas" className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {filtered.map((c) => {
              const selected = c.id === company?.id
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => choose(c.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors hover:bg-hover',
                      selected && 'bg-white/5',
                    )}
                  >
                    <span className={cn('min-w-0 flex-1 truncate', !c.active && 'text-muted')}>{c.name}</span>
                    {!c.active && (
                      <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-muted">Inativa</span>
                    )}
                    {selected && <Check size={15} className="shrink-0 text-orange" />}
                  </button>
                </li>
              )
            })}
            {filtered.length === 0 && (
              <li className="px-3 py-4 text-sm text-muted">
                {companies.length === 0 ? 'Nenhuma empresa cadastrada.' : 'Nenhuma empresa encontrada.'}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
