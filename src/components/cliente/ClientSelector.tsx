import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronDown, Users } from 'lucide-react'
import { rememberClient } from '@/components/layout/nav'
import type { ClientView } from '@/lib/types'

export interface ClientSelectorProps {
  clients: ClientView[]
  currentId: string
  /** sufixo da rota ('caixa' | 'orcamento') */
  section: 'caixa' | 'orcamento'
}

/** Seletor de cliente em pílula; trocar navega para a mesma seção do outro cliente. */
export function ClientSelector({ clients, currentId, section }: ClientSelectorProps) {
  const navigate = useNavigate()
  const { search } = useLocation()
  const sorted = useMemo(
    () => [...clients].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'pt-BR')),
    [clients],
  )
  return (
    <label className="relative inline-flex h-10 min-w-0 max-w-full items-center rounded-full border border-edge bg-card pl-4 pr-10 text-sm text-fg transition-colors focus-within:border-orange hover:bg-hover">
      <Users size={15} className="mr-2 shrink-0 text-muted" aria-hidden="true" />
      <span className="sr-only">Cliente</span>
      <select
        value={currentId}
        onChange={(e) => {
          rememberClient(e.target.value)
          navigate(`/cliente/${e.target.value}/${section}${search}`)
        }}
        className="min-w-0 max-w-[260px] cursor-pointer appearance-none truncate bg-transparent font-medium focus:outline-none"
      >
        {sorted.map((c) => (
          <option key={c.id} value={c.id} className="bg-card">
            {c.name}
            {!c.active ? ' (inativo)' : ''}
          </option>
        ))}
      </select>
      <ChevronDown size={15} className="pointer-events-none absolute right-4 text-muted" aria-hidden="true" />
    </label>
  )
}
