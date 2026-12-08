import { useEffect, useRef, useState } from 'react'
import { CalendarRange } from 'lucide-react'
import { cn } from './cn'
import { Button } from './Button'
import { matchPreset, presetPeriod, type Period, type PeriodPreset } from '@/hooks/usePeriod'
import { monthLabel } from '@/lib/format'

export interface PeriodFilterProps {
  value: Period
  onChange: (p: Period) => void
  /** presets exibidos (default todos) */
  presets?: PeriodPreset[]
  /** mostra botão de intervalo personalizado (default true) */
  allowCustom?: boolean
  className?: string
}

const PRESET_LABEL: Record<PeriodPreset, { short: string; title: string }> = {
  '1M': { short: '1M', title: 'Este mês' },
  '3M': { short: '3M', title: 'Últimos 3 meses' },
  '6M': { short: '6M', title: 'Últimos 6 meses' },
  '1A': { short: '1A', title: 'Últimos 12 meses' },
  ALL: { short: 'Tudo', title: 'Todo o período' },
}

/**
 * Pílulas pequenas de período (1M, 3M, 6M, 1A, Tudo) + intervalo personalizado (mês início/fim).
 * Use com `usePeriod()`: <PeriodFilter value={period} onChange={period.setPeriod} />
 */
export function PeriodFilter({
  value,
  onChange,
  presets = ['1M', '3M', '6M', '1A', 'ALL'],
  allowCustom = true,
  className,
}: PeriodFilterProps) {
  const active = matchPreset(value)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Period>({ inicio: value.inicio, fim: value.fim })
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setDraft({ inicio: value.inicio, fim: value.fim })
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
  }, [open, value.inicio, value.fim])

  return (
    <div ref={ref} className={cn('relative inline-flex items-center gap-1', className)}>
      <div className="inline-flex items-center gap-0.5 rounded-full border border-edge bg-card p-1">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            title={PRESET_LABEL[p].title}
            onClick={() => onChange(presetPeriod(p))}
            className={cn(
              'h-7 rounded-full px-3 text-xs font-medium transition-colors',
              active === p ? 'bg-white text-ink' : 'text-muted hover:text-fg',
            )}
          >
            {PRESET_LABEL[p].short}
          </button>
        ))}
        {allowCustom && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            title="Período personalizado"
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
              !active ? 'bg-white text-ink' : 'text-muted hover:text-fg',
            )}
          >
            <CalendarRange size={13} />
            {!active ? `${monthLabel(value.inicio)} – ${monthLabel(value.fim)}` : <span className="sr-only">Personalizado</span>}
          </button>
        )}
      </div>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-[18px] border border-edge bg-canvas p-4 shadow-pop animate-pop-in">
          <p className="mb-3 text-xs font-medium text-muted">Período personalizado</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted">
              Início
              <input
                type="month"
                value={draft.inicio}
                onChange={(e) => setDraft((d) => ({ ...d, inicio: e.target.value }))}
                className="h-9 rounded-field border border-edge bg-subtle px-2 text-sm text-fg focus:border-orange focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">
              Fim
              <input
                type="month"
                value={draft.fim}
                onChange={(e) => setDraft((d) => ({ ...d, fim: e.target.value }))}
                className="h-9 rounded-field border border-edge bg-subtle px-2 text-sm text-fg focus:border-orange focus:outline-none"
              />
            </label>
          </div>
          <Button
            size="sm"
            fullWidth
            className="mt-3"
            disabled={!draft.inicio || !draft.fim}
            onClick={() => {
              onChange(draft)
              setOpen(false)
            }}
          >
            Aplicar
          </Button>
        </div>
      )}
    </div>
  )
}
