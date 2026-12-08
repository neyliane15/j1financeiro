import { cn } from '@/components/ui/cn'

export interface HatchBarProps {
  /** 0..100 */
  percent: number
  /** classe de cor do preenchimento */
  fillClassName?: string
  label?: string
  value?: string
  className?: string
}

/** Barra horizontal sobre trilho hachurado (estilo "Allocation Performance"). */
export function HatchBar({ percent, fillClassName = 'bg-orange', label, value, className }: HatchBarProps) {
  const p = Math.max(0, Math.min(100, percent))
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {(label || value) && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted">{label}</span>
          <span className="font-medium tabular-nums text-fg">{value}</span>
        </div>
      )}
      <div
        className="relative h-3 overflow-hidden rounded-full bg-hatch"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(p)}
      >
        <div
          className={cn('absolute inset-y-0 left-0 rounded-full transition-[width] duration-500', fillClassName)}
          style={{ width: `${p}%`, minWidth: p > 0 ? 12 : 0 }}
        />
      </div>
    </div>
  )
}
