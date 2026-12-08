import { useId, type ReactNode } from 'react'
import { cn } from './cn'

export interface GaugeProps {
  /** valor atual */
  value: number
  /** máximo (default 100) */
  max?: number
  /** texto grande; default = valor arredondado */
  label?: ReactNode
  /** sufixo pequeno (ex.: "/100" ou "%") */
  suffix?: ReactNode
  /** legenda abaixo do arco */
  caption?: ReactNode
  /** cor do arco preenchido (default verde #3DDC84) */
  color?: string
  /** largura em px (altura = metade + texto) */
  size?: number
  /** espessura do arco */
  thickness?: number
  className?: string
}

/**
 * Gauge semicircular (estilo "Risk Score" do FinPoint): trilho hachurado + arco colorido
 * com marcador circular na ponta. Ex.: margem líquida, % do orçamento consumido.
 */
export function Gauge({
  value,
  max = 100,
  label,
  suffix,
  caption,
  color = '#3DDC84',
  size = 240,
  thickness = 28,
  className,
}: GaugeProps) {
  const uid = useId().replace(/:/g, '')
  const pct = Math.max(0, Math.min(1, max > 0 ? value / max : 0))
  const r = (size - thickness) / 2
  const cx = size / 2
  const cy = size / 2
  const half = Math.PI * r
  const angle = Math.PI * (1 - pct) // 180° -> 0°
  const mx = cx + r * Math.cos(angle)
  const my = cy - r * Math.sin(angle)
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`

  return (
    <div className={cn('flex flex-col items-center', className)}>
      <div className="relative" style={{ width: size, height: size / 2 + thickness / 2 }}>
        <svg width={size} height={size / 2 + thickness / 2} role="img" aria-label={`${Math.round(pct * 100)}%`}>
          <defs>
            <pattern id={`g-hatch-${uid}`} patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="8" stroke="#2A2A2C" strokeWidth="2" />
            </pattern>
          </defs>
          <path d={arc} fill="none" stroke={`url(#g-hatch-${uid})`} strokeWidth={thickness} />
          <path
            d={arc}
            fill="none"
            stroke={color}
            strokeWidth={thickness}
            strokeLinecap="round"
            strokeDasharray={`${half * pct} ${half}`}
            style={{ transition: 'stroke-dasharray .6s ease' }}
          />
          {pct > 0 && (
            <>
              <circle cx={mx} cy={my} r={thickness / 2 - 3} fill="#FFFFFF" />
              <circle cx={mx} cy={my} r={thickness / 2 - 9} fill={color} />
            </>
          )}
        </svg>
        <div className="absolute inset-x-0 bottom-1 flex items-baseline justify-center gap-1">
          <span className="text-4xl font-semibold tabular-nums text-fg">{label ?? Math.round(value)}</span>
          {suffix && <span className="text-lg text-muted">{suffix}</span>}
        </div>
      </div>
      {caption && <p className="mt-3 text-center text-xs text-muted">{caption}</p>}
    </div>
  )
}
