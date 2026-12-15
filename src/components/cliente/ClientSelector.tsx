import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronDown, Users } from 'lucide-react'
import { rememberClient } from '@/components/layout/nav'
import { CLIENT_STATUS_LABEL, CLIENT_STATUS_ORDER, type ClientView } from '@/lib/types'
import { clientStatus } from './status'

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
  // agrupado por status: Em andamento, Ativo, Concluído, Inativo
  const groups = useMemo(
    () =>
      CLIENT_STATUS_ORDER.map((st) => ({
        status: st,
        items: clients
          .filter((c) => clientStatus(c) === st)
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      })).filter((g) => g.items.length > 0),
    [clients],
  )
  return (
    <label className="relative inline-flex h-10 min-w-0 max-w-full items-center rounded-full border border-edge bg-card pl-4 pr-10 text-sm text-fg transition-colors focus-within:border-brand hover:bg-hover">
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
        {groups.map((g) => (
          <optgroup key={g.status} label={CLIENT_STATUS_LABEL[g.status]} className="bg-card">
            {g.items.map((c) => (
              <option key={c.id} value={c.id} className="bg-card">
                {c.name}
                {c.obra_name ? ` — ${c.obra_name}` : ''}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <ChevronDown size={15} className="pointer-events-none absolute right-4 text-muted" aria-hidden="true" />
    </label>
  )
}
