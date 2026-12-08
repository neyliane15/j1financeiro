import type { ReactNode } from 'react'
import { formatBRL } from '@/lib/format'

interface TooltipPayloadItem {
  name?: string | number
  value?: number | string | (number | string)[]
  color?: string
  fill?: string
  stroke?: string
  dataKey?: string | number | ((obj: unknown) => unknown)
  payload?: Record<string, unknown>
}

export interface ChartTooltipProps {
  /** injetados pelo recharts */
  active?: boolean
  payload?: readonly TooltipPayloadItem[] | TooltipPayloadItem[]
  label?: string | number
  /** formata o rótulo (ex.: monthLabel) */
  labelFormatter?: (label: string | number) => ReactNode
  /** formata valores (default formatBRL) */
  valueFormatter?: (value: number) => string
  /** nomes amigáveis por dataKey: { entradas: 'Entradas' } */
  names?: Record<string, string>
  /** conteúdo extra no rodapé (ex.: <TrendBadge/>) */
  footer?: (payload: TooltipPayloadItem[]) => ReactNode
}

/**
 * Tooltip em card preto arredondado para recharts.
 * Uso: <Tooltip content={<ChartTooltip labelFormatter={monthLabel} names={{entradas:'Entradas'}} />} cursor={{ fill: 'rgba(255,255,255,.04)' }} />
 */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter = formatBRL,
  names,
  footer,
}: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null
  const items = [...payload]
  return (
    <div className="min-w-[160px] rounded-[14px] border border-edge bg-canvas px-3.5 py-3 text-xs text-fg shadow-pop">
      {label !== undefined && label !== '' && (
        <p className="mb-2 font-medium text-muted">{labelFormatter ? labelFormatter(label) : label}</p>
      )}
      <ul className="space-y-1.5">
        {items.map((it, i) => {
          const key = typeof it.dataKey === 'function' ? String(i) : String(it.dataKey ?? it.name ?? i)
          const raw = Array.isArray(it.value) ? it.value[it.value.length - 1] : it.value
          const n = typeof raw === 'number' ? raw : Number(raw)
          return (
            <li key={key + i} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2 text-muted">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: it.color ?? it.stroke ?? it.fill ?? '#fff' }}
                />
                {names?.[key] ?? it.name}
              </span>
              <span className="font-semibold tabular-nums text-white">
                {Number.isFinite(n) ? valueFormatter(n) : String(raw ?? '')}
              </span>
            </li>
          )
        })}
      </ul>
      {footer && <div className="mt-2 border-t border-edge pt-2">{footer(items)}</div>}
    </div>
  )
}
