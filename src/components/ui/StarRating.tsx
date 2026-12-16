import { Star } from 'lucide-react'
import { cn } from './cn'

/** Estrelas (1–5): só leitura ou editável (clicar na mesma nota apaga). */
export function StarRating({
  value,
  onChange,
  size = 14,
  label = 'Avaliação',
  className,
}: {
  value: number | null | undefined
  onChange?: (v: number | null) => void
  size?: number
  label?: string
  className?: string
}) {
  const v = value ?? 0
  if (!onChange) {
    return (
      <span
        role="img"
        aria-label={v ? `${label}: ${v} de 5 estrelas` : `${label}: sem avaliação`}
        title={v ? `${v} de 5` : 'Sem avaliação'}
        className={cn('inline-flex items-center gap-0.5', className)}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <Star
            key={n}
            size={size}
            aria-hidden="true"
            className={n <= v ? 'fill-yellow text-yellow' : 'text-white/20'}
          />
        ))}
      </span>
    )
  }
  return (
    <span role="radiogroup" aria-label={label} className={cn('inline-flex items-center gap-0.5', className)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={v === n}
          aria-label={`${n} estrela${n > 1 ? 's' : ''}`}
          title={v === n ? 'Clique de novo para tirar a avaliação' : `${n} de 5`}
          onClick={() => onChange(v === n ? null : n)}
          className="rounded p-0.5 transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Star size={size} aria-hidden="true" className={n <= v ? 'fill-yellow text-yellow' : 'text-white/25'} />
        </button>
      ))}
    </span>
  )
}
