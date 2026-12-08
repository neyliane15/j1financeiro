import type { ReactNode } from 'react'
import { cn } from './cn'

export interface FieldProps {
  label?: ReactNode
  error?: string | null
  hint?: ReactNode
  htmlFor?: string
  required?: boolean
  className?: string
  children: ReactNode
}

/** Wrapper de rótulo + erro usado por Input/Select/Textarea/CurrencyInput. */
export function Field({ label, error, hint, htmlFor, required, className, children }: FieldProps) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={htmlFor} className="text-xs font-medium text-muted">
          {label}
          {required && <span className="ml-0.5 text-orange">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p className="text-xs font-medium text-negative">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

export const controlClass = (error?: string | null) =>
  cn(
    'w-full rounded-field border bg-subtle px-4 text-sm text-fg placeholder:text-muted/70 transition',
    'focus:outline-none focus:border-orange focus:ring-1 focus:ring-orange/40',
    'disabled:opacity-60',
    error ? 'border-negative' : 'border-edge',
  )
