import { Layers } from 'lucide-react'
import { cn } from '@/components/ui/cn'
import { NO_UNIT_ID, useBusinessUnit } from '@/hooks/useBusinessUnit'

/**
 * Pílulas "Todas · <unidades> · Sem unidade" (CONTRATO_V2 §1). Oculto quando a empresa não tem unidades.
 * "Todas" = soma das unidades + registros sem unidade; a pílula "Sem unidade" só aparece quando existem
 * contas/lançamentos sem unidade (ex.: dados anteriores à V2), para que a soma fique explícita.
 * A seleção vai para ?unidade= e localStorage (por empresa) e é usada por useRpc e pelas listas.
 */
export function BusinessUnitSwitcher({ className }: { className?: string }) {
  const { units, selectedId, setSelected, hasUnits, hasRecordsWithoutUnit } = useBusinessUnit()
  if (!hasUnits) return null
  const options = [
    { id: null as string | null, name: 'Todas', color: null as string | null },
    ...units,
    ...(hasRecordsWithoutUnit ? [{ id: NO_UNIT_ID as string | null, name: 'Sem unidade', color: null }] : []),
  ]
  const titles: Record<string, string> = {
    all: hasRecordsWithoutUnit
      ? 'Todas as unidades, incluindo contas e lançamentos sem unidade'
      : 'Todas as unidades',
    [NO_UNIT_ID]: 'Somente contas e lançamentos sem unidade definida',
  }
  return (
    <div
      role="radiogroup"
      aria-label="Unidade de negócio"
      className={cn(
        'scrollbar-none flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-full border border-edge bg-card p-1',
        className,
      )}
    >
      <span className="hidden items-center gap-1.5 pl-3 pr-1 text-xs text-muted sm:inline-flex">
        <Layers size={14} /> Unidade
      </span>
      {options.map((u) => {
        const active = selectedId === u.id
        return (
          <button
            key={u.id ?? 'all'}
            type="button"
            role="radio"
            aria-checked={active}
            title={titles[u.id ?? 'all']}
            onClick={() => setSelected(u.id)}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition-colors',
              active ? 'bg-white text-ink' : 'text-fg/75 hover:text-white',
            )}
          >
            {u.id === NO_UNIT_ID ? (
              <span aria-hidden className="h-2 w-2 rounded-full border border-dashed border-muted" />
            ) : (
              u.id && (
                <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: u.color || '#009D71' }} />
              )
            )}
            {u.name}
          </button>
        )
      })}
    </div>
  )
}
