import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from './cn'

/**
 * default = card escuro #18181A; subtle = sub-card interno #202022 (rounded-16);
 * accent = card de destaque laranja; light = card branco com texto escuro.
 * ('white' e 'dark' são aliases de 'light' e 'default' por compatibilidade.)
 */
export type CardVariant = 'default' | 'subtle' | 'accent' | 'light' | 'white' | 'dark'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant
  /** padding interno (default true = p-5 sm:p-6; subtle = p-4) */
  padded?: boolean
}

const variants: Record<CardVariant, string> = {
  default: 'bg-card border border-line text-fg rounded-card',
  dark: 'bg-card border border-line text-fg rounded-card',
  subtle: 'bg-subtle text-fg rounded-sub',
  accent: 'bg-orange text-white rounded-card',
  light: 'bg-white text-ink rounded-card',
  white: 'bg-white text-ink rounded-card',
}

export function Card({ variant = 'default', padded = true, className, ...rest }: CardProps) {
  return (
    <div
      className={cn(variants[variant], padded && (variant === 'subtle' ? 'p-4' : 'p-5 sm:p-6'), className)}
      {...rest}
    />
  )
}

export interface CardHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  className?: string
}

/** Cabeçalho padrão de card: título à esquerda, ações (pílulas/botões redondos) à direita. */
export function CardHeader({ title, subtitle, actions, className }: CardHeaderProps) {
  return (
    <div className={cn('mb-5 flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h3 className="text-[15px] font-medium leading-tight">{title}</h3>
        {subtitle && <p className="mt-1 text-sm opacity-60">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export interface StatLabelProps {
  children: ReactNode
  /** cor do traço vertical antes do rótulo */
  tone?: 'orange' | 'green' | 'yellow' | 'white' | 'red'
  className?: string
}

const toneBar = {
  orange: 'bg-orange',
  green: 'bg-positive',
  yellow: 'bg-yellow',
  white: 'bg-white',
  red: 'bg-negative',
}

/** Rótulo de mini-KPI com traço vertical colorido (ex.: "| Stocks"). */
export function StatLabel({ children, tone = 'orange', className }: StatLabelProps) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-xs text-muted', className)}>
      <span className={cn('h-3 w-[2px] rounded-full', toneBar[tone])} />
      {children}
    </span>
  )
}
