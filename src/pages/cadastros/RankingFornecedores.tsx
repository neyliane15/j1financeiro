import { useMemo, useState } from 'react'
import { Search, Trophy } from 'lucide-react'
import { Card, EmptyState, Input, PageHeader, PageSpinner, Select, Table, TBody, TD, TEmpty, TH, THead, TR } from '@/components/ui'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { matchesSearch } from '@/components/cliente/utils'
import { PartyRateStars, RankBadge } from '@/components/ranking/PartyRateStars'
import { useSupplierRanking } from '@/components/ranking/ranking'
import { formatBRL } from '@/lib/format'
import type { PartyType } from '@/lib/types'

type Kind = 'fornecedor' | 'prestador' | 'todos'
const TYPES: Record<Kind, PartyType[]> = {
  fornecedor: ['fornecedor'],
  prestador: ['prestador'],
  todos: ['fornecedor', 'prestador'],
}
const TYPE_LABEL: Record<PartyType, string> = { fornecedor: 'Fornecedor', prestador: 'Prestador', colaborador: 'Colaborador' }

/** Todos os fornecedores do melhor para o pior (estrelas; empate: total pago no ano). */
export default function RankingFornecedores() {
  const thisYear = new Date().getFullYear()
  const [year, setYear] = useState(thisYear)
  const [kind, setKind] = useState<Kind>('fornecedor')
  const [search, setSearch] = useState('')
  const ranking = useSupplierRanking(TYPES[kind], year)
  const rows = useMemo(
    () => ranking.data.filter((r) => matchesSearch(search, r.party.name, r.party.role, r.party.document)),
    [ranking.data, search],
  )
  const rated = ranking.data.filter((r) => r.rating).length
  const years = Array.from({ length: 6 }, (_, i) => thisYear - i)

  return (
    <div>
      <PageHeader
        title="Ranking de fornecedores"
        subtitle="Do melhor para o pior avaliado (estrelas). Empate: quem recebeu mais no ano. Use para decidir as compras."
      />
      <Card>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <SegmentedControl<Kind>
            label="Tipo de cadastro"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'fornecedor', label: 'Fornecedores' },
              { value: 'prestador', label: 'Prestadores' },
              { value: 'todos', label: 'Todos' },
            ]}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_160px] lg:w-[520px]">
            <Input
              aria-label="Buscar no ranking"
              placeholder="Buscar por nome ou ramo"
              leftIcon={<Search size={16} />}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="rounded-full"
            />
            <Select aria-label="Ano dos pagamentos" value={String(year)} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  Pago em {y}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {ranking.isError ? (
          <QueryError error={ranking.error} onRetry={ranking.refetch} />
        ) : ranking.isLoading ? (
          <PageSpinner />
        ) : ranking.data.length === 0 ? (
          <EmptyState
            icon={<Trophy size={22} />}
            title="Nenhum cadastro ativo"
            description="Cadastre fornecedores em Cadastros → Fornecedores e avalie com estrelas."
          />
        ) : (
          <>
            <p className="mb-3 text-sm text-muted">
              {rated} de {ranking.data.length} avaliado(s). Clique nas estrelas para avaliar.
            </p>
            <Table aria-label="Ranking de fornecedores">
              <THead>
                <tr>
                  <TH className="w-16">Posição</TH>
                  <TH>Nome</TH>
                  <TH>Avaliação</TH>
                  <TH>Ramo / especialidade</TH>
                  {kind === 'todos' && <TH>Tipo</TH>}
                  <TH align="right">Pagamentos</TH>
                  <TH align="right">Pago em {year}</TH>
                </tr>
              </THead>
              <TBody>
                {rows.length === 0 ? (
                  <TEmpty colSpan={kind === 'todos' ? 7 : 6}>Nada encontrado.</TEmpty>
                ) : (
                  rows.map((r) => (
                    <TR key={r.party.id}>
                      <TD>
                        <RankBadge position={r.position} rated={!!r.rating} />
                      </TD>
                      <TD>
                        <p className="font-medium text-fg">{r.party.name}</p>
                        {r.party.document && <p className="text-xs text-muted">{r.party.document}</p>}
                      </TD>
                      <TD>
                        <PartyRateStars party={r.party} />
                        {!r.rating && <p className="text-xs text-muted">Sem avaliação</p>}
                      </TD>
                      <TD>{r.party.role || <span className="text-muted">—</span>}</TD>
                      {kind === 'todos' && <TD>{TYPE_LABEL[r.party.type]}</TD>}
                      <TD numeric>{r.payments || <span className="text-muted">—</span>}</TD>
                      <TD numeric>{r.paid ? formatBRL(r.paid) : <span className="text-muted">—</span>}</TD>
                    </TR>
                  ))
                )}
              </TBody>
            </Table>
          </>
        )}
      </Card>
    </div>
  )
}
