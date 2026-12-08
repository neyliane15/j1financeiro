import { useId, type ReactNode } from 'react'
import { cn } from './cn'

export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  /** rótulo visível ao lado (também usado como nome acessível) */
  label?: ReactNode
  /** nome acessível quando não há rótulo visível */
  ariaLabel?: string
  description?: ReactNode
  disabled?: boolean
  className?: string
}

/** Interruptor liga/desliga (pílula verde quando ativo). */
export function Switch({ checked, onChange, label, ariaLabel, description, disabled, className }: SwitchProps) {
  const id = useId()
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label ? undefined : ariaLabel}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/60 disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'border-positive bg-positive' : 'border-edge bg-subtle',
        )}
      >
        <span
          className={cn(
            'inline-block h-4 w-4 rounded-full transition-transform',
            checked ? 'translate-x-[22px] bg-ink' : 'translate-x-[3px] bg-muted',
          )}
        />
      </button>
      {(label || description) && (
        <label htmlFor={id} className="cursor-pointer select-none">
          {label && <span className="block text-sm text-fg">{label}</span>}
          {description && <span className="block text-xs text-muted">{description}</span>}
        </label>
      )}
    </div>
  )
}
