/**
 * <defs> com padrão de hachura diagonal para recharts (trilho "vazio" das barras).
 * Coloque DENTRO do gráfico recharts:
 *   <BarChart ...>
 *     <HatchPattern />           // id padrão "hatch"
 *     <Bar dataKey="v" background={{ fill: 'url(#hatch)', radius: 12 }} fill="#EE4B1F" radius={12} />
 * Também serve em <Area fill="url(#hatch)" />. Para uso fora de SVG, use a classe CSS `bg-hatch`.
 */
export interface HatchPatternProps {
  id?: string
  /** cor das listras (default #2A2A2C) */
  color?: string
  /** cor de fundo (default transparente) */
  background?: string
  /** espaçamento entre listras em px (default 8) */
  size?: number
  /** espessura da listra (default 2) */
  strokeWidth?: number
}

export function HatchPattern({
  id = 'hatch',
  color = '#2A2A2C',
  background = 'transparent',
  size = 8,
  strokeWidth = 2,
}: HatchPatternProps) {
  return (
    <defs>
      <pattern id={id} patternUnits="userSpaceOnUse" width={size} height={size} patternTransform="rotate(45)">
        <rect width={size} height={size} fill={background} />
        <line x1="0" y1="0" x2="0" y2={size} stroke={color} strokeWidth={strokeWidth} />
      </pattern>
    </defs>
  )
}

/** Gradiente vertical para áreas (ex.: linha amarela sobre área laranja). */
export function AreaGradient({ id = 'areaFill', color = '#FFC72C', from = 0.35, to = 0 }: { id?: string; color?: string; from?: number; to?: number }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={color} stopOpacity={from} />
        <stop offset="100%" stopColor={color} stopOpacity={to} />
      </linearGradient>
    </defs>
  )
}

/** Cores padrão para gráficos. */
export const CHART_COLORS = {
  orange: '#EE4B1F',
  yellow: '#FFC72C',
  white: '#FFFFFF',
  green: '#3DDC84',
  red: '#FF5A4E',
  grid: '#2A2A2C',
  axis: '#8A8A8E',
  muted: '#8A8A8E',
} as const

/** Props comuns de eixos/grid para manter o estilo: <XAxis {...axisProps} /> */
export const axisProps = {
  stroke: '#8A8A8E',
  tick: { fill: '#8A8A8E', fontSize: 12 },
  tickLine: false,
  axisLine: false,
} as const

export const gridProps = {
  stroke: '#2A2A2C',
  strokeDasharray: '4 4',
  vertical: false,
} as const
