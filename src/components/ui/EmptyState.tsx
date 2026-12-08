import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'
import { cn } from './cn'

export interface EmptyStateProps {
  title?: ReactNode
  description?: ReactNode
  icon?: ReactNode
  /** botão/ação */
  action?: ReactNode
  className?: string
}

export function EmptyState({
  title = 'Nada por aqui ainda',
  description,
  icon = <Inbox size={22} />,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}>
      <span className="flex h-14 w-14 items-center justify-center rounded-full border border-edge bg-subtle text-muted">
        {icon}
      </span>
      <div>
        <p className="font-medium text-fg">{title}</p>
        {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}
