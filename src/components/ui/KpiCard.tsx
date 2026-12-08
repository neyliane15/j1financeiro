import type { ReactNode } from 'react'
import { cn } from './cn'
import { Card, type CardVariant } from './Card'
import { TrendBadge } from './Badge'
import { formatBRL } from '@/lib/format'

export interface KpiCardProps {
  title: ReactNode
  /** número => formatado em BRL (a menos que `format` seja informado); string/ReactNode => exibido como está */
  value: number | string | ReactNode
  /** formatador customizado p/ valores numéricos */
  format?: (n: number) => string
  icon?: ReactNode
  /** variação percentual (ex.: 4.7) => TrendBadge */
  change?: number | null
  /** sufixo da variação (default '%'; ex.: ' p.p.') */
  changeSuffix?: string
  /** inverte cores da variação (ex.: despesas) */
  invertChange?: boolean
  /** texto pequeno abaixo do valor */
  hint?: ReactNode
  variant?: CardVariant
  loading?: boolean
  className?: string
  /** tom do valor */
  tone?: 'default' | 'positive' | 'negative'
}

export function KpiCard({
  title,
  value,
  format = formatBRL,
  icon,
  change,
  changeSuffix,
  invertChange,
  hint,
  variant = 'default',
  loading,
  className,
  tone = 'default',
}: KpiCardProps) {
  const onColored = variant === 'accent' || variant === 'light' || variant === 'white'
  return (
    <Card variant={variant} className={cn('flex flex-col gap-4', className)}>
      <div className="flex items-center justify-between gap-3">
        <span className={cn('text-sm', onColored ? 'opacity-80' : 'text-muted')}>{title}</span>
        {icon && (
          <span
            className={cn(
              'flex h-10 w-10 items-center justify-center rounded-full border',
              onColored ? 'border-current/20 bg-black/10' : 'border-edge text-fg',
            )}
          >
            {icon}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {loading ? (
          <span className="h-9 w-40 animate-pulse rounded-xl bg-white/10" />
        ) : (
          <span
            className={cn(
              'text-[28px] font-semibold leading-none tracking-tight tabular-nums sm:text-[32px]',
              tone === 'positive' && 'text-positive',
              tone === 'negative' && 'text-negative',
            )}
          >
            {typeof value === 'number' ? format(value) : value}
          </span>
        )}
        {!loading && <TrendBadge value={change} suffix={changeSuffix} invert={invertChange} />}
      </div>
      {hint && <div className={cn('text-xs', onColored ? 'opacity-80' : 'text-muted')}>{hint}</div>}
    </Card>
  )
}
