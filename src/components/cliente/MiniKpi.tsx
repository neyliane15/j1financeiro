import type { ReactNode } from 'react'
import { Card, StatLabel } from '@/components/ui/Card'
import { cn } from '@/components/ui/cn'

/** Sub-card de mini-KPI com traço colorido antes do rótulo (estilo "Stocks/Bonds" da referência). */
export function MiniKpi({
  label,
  value,
  tone,
  valueClass,
  hint,
}: {
  label: string
  value: ReactNode
  tone: 'orange' | 'green' | 'yellow' | 'white' | 'red'
  valueClass?: string
  hint?: ReactNode
}) {
  return (
    <Card variant="subtle" className="flex flex-col justify-between gap-3">
      <StatLabel tone={tone}>{label}</StatLabel>
      <div>
        <span className={cn('block whitespace-nowrap text-base font-semibold tabular-nums min-[400px]:text-lg sm:text-xl', valueClass)}>{value}</span>
        {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
      </div>
    </Card>
  )
}
