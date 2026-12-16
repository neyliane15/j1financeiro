import { useMemo } from 'react'
import { usePaidByParty, usePartiesOf } from '@/components/cadastros/queries'
import type { Party, PartyType } from '@/lib/types'

export interface RankedParty {
  party: Party
  position: number
  rating: number | null
  paid: number
  payments: number
}

/**
 * Ranking de fornecedores: mais estrelas primeiro; empate => quem mais recebeu no ano;
 * depois nome. Só cadastros ativos. Sem avaliação vão para o fim.
 */
export function useSupplierRanking(types: PartyType[], year: number) {
  const parties = usePartiesOf(types)
  const paid = usePaidByParty(year)
  const data = useMemo<RankedParty[]>(() => {
    const list = (parties.data ?? []).filter((p) => p.active)
    return list
      .map((p) => ({
        party: p,
        rating: p.rating ?? null,
        paid: paid.data?.get(p.id)?.total ?? 0,
        payments: paid.data?.get(p.id)?.count ?? 0,
      }))
      .sort(
        (a, b) =>
          (b.rating ?? 0) - (a.rating ?? 0) || b.paid - a.paid || a.party.name.localeCompare(b.party.name, 'pt-BR'),
      )
      .map((r, i) => ({ ...r, position: i + 1 }))
  }, [parties.data, paid.data])
  return {
    data,
    isLoading: parties.isLoading,
    isError: parties.isError,
    error: parties.error,
    refetch: () => void parties.refetch(),
  }
}
