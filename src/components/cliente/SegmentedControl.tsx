import { cn } from '@/components/ui/cn'

export interface SegmentOption<T extends string> {
  value: T
  label: string
  /** classe do item ativo (default pílula branca) */
  activeClassName?: string
}

export interface SegmentedControlProps<T extends string> {
  value: T
  onChange: (v: T) => void
  options: SegmentOption<T>[]
  /** nome acessível do grupo */
  label: string
  size?: 'sm' | 'md'
  className?: string
}

/** Grupo de pílulas (radio) — filtros e escolhas curtas. */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'sm',
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn('scrollbar-none inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-edge bg-card p-1', className)}
    >
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'shrink-0 whitespace-nowrap rounded-full px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60',
              size === 'sm' ? 'h-7 text-xs' : 'h-9 flex-1 px-4 text-sm',
              active ? (o.activeClassName ?? 'bg-white text-ink') : 'text-muted hover:text-fg',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
