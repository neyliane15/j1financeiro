import { Link } from 'react-router-dom'
import { ArrowUpRight, Trophy } from 'lucide-react'
import { Card, CardHeader, EmptyState } from '@/components/ui'
import { StarRating } from '@/components/ui/StarRating'
import { IconLink, QueryError, Skeleton } from '@/components/empresa/shared'
import { formatBRL } from '@/lib/format'
import { RankBadge } from './PartyRateStars'
import { useSupplierRanking } from './ranking'

const TYPES = ['fornecedor' as const]

/** Dashboard: os 5 melhores fornecedores (estrelas) e link para o ranking completo. */
export function TopSuppliersCard() {
  const year = new Date().getFullYear()
  const ranking = useSupplierRanking(TYPES, year)
  const top = ranking.data.filter((r) => r.rating).slice(0, 5)
  return (
    <Card className="flex flex-col">
      <CardHeader
        title="Melhores fornecedores"
        subtitle="Ranking por estrelas · empate: mais pago no ano"
        actions={<IconLink to="/cadastros/ranking-fornecedores" label="Abrir ranking de fornecedores" icon={<ArrowUpRight size={16} />} />}
      />
      {ranking.isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : ranking.isError ? (
        <QueryError error={ranking.error} onRetry={ranking.refetch} />
      ) : top.length === 0 ? (
        <EmptyState
          icon={<Trophy size={20} />}
          title="Nenhum fornecedor avaliado"
          description="Dê estrelas aos fornecedores no ranking ou no Contas a Pagar."
          className="py-6"
          action={
            <Link to="/cadastros/ranking-fornecedores" className="text-sm font-medium text-brand hover:underline">
              Avaliar fornecedores
            </Link>
          }
        />
      ) : (
        <ol aria-label="Melhores fornecedores" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {top.map((r) => (
            <li key={r.party.id} className="flex items-center gap-3 rounded-sub bg-subtle p-3 xl:flex-col xl:items-start">
              <RankBadge position={r.position} rated />
              <div className="min-w-0 flex-1 xl:w-full">
                <p className="truncate text-sm font-medium text-fg">{r.party.name}</p>
                {r.party.role && <p className="truncate text-xs text-muted">{r.party.role}</p>}
              </div>
              <div className="flex flex-col items-end gap-0.5 xl:items-start">
                <StarRating value={r.rating} size={13} label={`Avaliação de ${r.party.name}`} />
                {r.paid > 0 && <span className="text-xs tabular-nums text-muted">{formatBRL(r.paid)} em {year}</span>}
              </div>
            </li>
          ))}
        </ol>
      )}
      <Link to="/cadastros/ranking-fornecedores" className="mt-auto pt-3 text-sm font-medium text-brand hover:underline">
        Ver ranking completo
      </Link>
    </Card>
  )
}
