import { cn } from './cn'

export interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg'
  className?: string
  label?: string
}

const sizes = { sm: 'h-4 w-4 border-2', md: 'h-6 w-6 border-2', lg: 'h-10 w-10 border-[3px]' }

export function Spinner({ size = 'md', className, label }: SpinnerProps) {
  return (
    <span role="status" aria-label={label ?? 'Carregando'} className={cn('inline-flex items-center gap-2', className)}>
      <span className={cn('animate-spin rounded-full border-current border-t-transparent opacity-80', sizes[size])} />
      {label && <span className="text-sm text-muted">{label}</span>}
    </span>
  )
}

/** Spinner centralizado para áreas de página/card. */
export function PageSpinner({ label = 'Carregando...' }: { label?: string }) {
  return (
    <div className="flex min-h-[200px] w-full items-center justify-center text-fg">
      <Spinner size="lg" label={label} />
    </div>
  )
}
