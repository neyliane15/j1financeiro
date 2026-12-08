import type { ReactNode } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { cn } from './cn'

export type BadgeVariant =
  | 'pago'
  | 'recebido'
  | 'pendente'
  | 'vencido'
  | 'comprado'
  | 'orcado'
  | 'cancelado'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'neutral'
  | 'orange'
  | 'light'
  | 'up'
  | 'down'

const styles: Record<BadgeVariant, string> = {
  pago: 'bg-positive-soft text-positive',
  recebido: 'bg-positive-soft text-positive',
  success: 'bg-positive-soft text-positive',
  pendente: 'bg-yellow-soft text-yellow',
  warning: 'bg-yellow-soft text-yellow',
  vencido: 'bg-negative-soft text-negative',
  danger: 'bg-negative-soft text-negative',
  comprado: 'bg-orange-soft text-orange',
  orange: 'bg-orange text-white',
  orcado: 'bg-white/10 text-fg',
  info: 'bg-white/10 text-fg',
  cancelado: 'bg-white/5 text-muted line-through',
  neutral: 'bg-white/5 text-muted',
  light: 'bg-white text-ink',
  up: 'bg-positive text-ink',
  down: 'bg-white text-ink',
}

/** Rótulos padrão para os status do contrato. */
export const STATUS_LABEL: Partial<Record<BadgeVariant, string>> = {
  pago: 'Pago',
  recebido: 'Recebido',
  pendente: 'Pendente',
  vencido: 'Vencido',
  comprado: 'Comprado',
  orcado: 'Orçado',
  cancelado: 'Cancelado',
}

export interface BadgeProps {
  variant?: BadgeVariant
  /** se omitido e a variante for um status, usa STATUS_LABEL */
  children?: ReactNode
  icon?: ReactNode
  className?: string
}

export function Badge({ variant = 'neutral', children, icon, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium',
        styles[variant],
        className,
      )}
    >
      {icon}
      {children ?? STATUS_LABEL[variant] ?? variant}
    </span>
  )
}

/** Atalho: <StatusBadge status="vencido" /> */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const v = (status in styles ? status : 'neutral') as BadgeVariant
  return <Badge variant={v} className={className} />
}

export interface TrendBadgeProps {
  /** variação; ex.: 4.7 (=> "4,7%") */
  value: number | null | undefined
  /** sufixo (default '%') */
  suffix?: string
  /** inverte a semântica (ex.: despesas: subir é ruim) */
  invert?: boolean
  className?: string
}

/** Pílula de variação: verde com ↗ (positivo) ou branca com ↙ (negativo), como no FinPoint. */
export function TrendBadge({ value, suffix = '%', invert, className }: TrendBadgeProps) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const up = value >= 0
  const good = invert ? !up : up
  // percentuais exibidos no máximo como ±999%
  const abs = Math.abs(value)
  const capped = abs > 999
  const txt = (capped ? '> 999' : abs.toLocaleString('pt-BR', { maximumFractionDigits: 1 })) + suffix
  return (
    <Badge
      variant={good ? 'up' : 'down'}
      icon={up ? <ArrowUpRight size={12} strokeWidth={2.5} /> : <ArrowDownLeft size={12} strokeWidth={2.5} />}
      className={cn('tabular-nums', className)}
    >
      {txt}
    </Badge>
  )
}
