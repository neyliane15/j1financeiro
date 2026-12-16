import { useQueryClient } from '@tanstack/react-query'
import { StarRating } from '@/components/ui/StarRating'
import { useToast } from '@/components/ui/Toast'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { Party } from '@/lib/types'

/** Estrelas editáveis de um cadastro (salva na hora). */
export function PartyRateStars({ party, size = 16 }: { party: Party; size?: number }) {
  const toast = useToast()
  const qc = useQueryClient()
  async function rate(v: number | null) {
    const { error } = await supabase.from('parties').update({ rating: v }).eq('id', party.id)
    if (error) {
      toast.error(getErrorMessage(error))
      return
    }
    await qc.invalidateQueries({ queryKey: ['cadastros'] })
    toast.success(v ? `"${party.name}" avaliado com ${v} estrela${v > 1 ? 's' : ''}.` : `Avaliação de "${party.name}" removida.`)
  }
  return <StarRating value={party.rating} size={size} label={`Avaliação de ${party.name}`} onChange={(v) => void rate(v)} />
}

/** Posição no ranking (1º, 2º e 3º destacados). */
export function RankBadge({ position, rated }: { position: number; rated: boolean }) {
  const medal =
    rated && position === 1
      ? 'bg-yellow text-ink'
      : rated && position === 2
        ? 'bg-[#C9CDD2] text-ink'
        : rated && position === 3
          ? 'bg-[#C98A4B] text-ink'
          : 'bg-white/10 text-fg'
  return (
    <span
      aria-label={`${position}º lugar`}
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${medal}`}
    >
      {position}º
    </span>
  )
}
