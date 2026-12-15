import { Fragment, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Card, CardHeader, EmptyState, Table, TBody, TD, TFoot, TH, THead, cn } from '@/components/ui'
import { QueryError, TableSkeleton, num } from '@/components/empresa/shared'
import { formatBRL, formatPercent } from '@/lib/format'
import { useRpc } from '@/hooks/useSupabaseQuery'

type Tipo = 'saida' | 'entrada'

interface Group {
  name: string
  order: string
  total: number
  subs: { name: string; total: number }[]
}

/** Fluxo de caixa realizado no período por categoria → subcategoria do plano de contas. */
export function CashFlowByCategory({ start, end, label }: { start: string; end: string; label: string }) {
  const q = useRpc('rpc_cash_flow_by_category', { p_start: start, p_end: end })
  const [tipo, setTipo] = useState<Tipo>('saida')
  const [open, setOpen] = useState<Set<string>>(new Set())

  const groups = useMemo(() => {
    const map = new Map<string, { order: string; total: number; subs: Map<string, number> }>()
    for (const r of q.data ?? []) {
      if (r.tipo !== tipo) continue
      const g = map.get(r.category_name) ?? { order: r.category_order, total: 0, subs: new Map<string, number>() }
      const val = num(r.total)
      g.total += val
      const sub = r.subcategory_name
      if (sub) g.subs.set(sub, (g.subs.get(sub) ?? 0) + val)
      map.set(r.category_name, g)
    }
    const out: Group[] = [...map.entries()].map(([name, g]) => {
      const subs = [...g.subs.entries()].map(([n, t]) => ({ name: n, total: t })).sort((a, b) => b.total - a.total)
      const direct = g.total - subs.reduce((t, s) => t + s.total, 0)
      if (subs.length && Math.abs(direct) >= 0.005) subs.push({ name: 'Sem subcategoria', total: direct })
      return { name, order: g.order, total: g.total, subs }
    })
    return out.sort((a, b) => a.order.localeCompare(b.order) || b.total - a.total)
  }, [q.data, tipo])

  const total = groups.reduce((t, g) => t + g.total, 0)
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })

  return (
    <Card>
      <CardHeader
        title="Por categoria"
        subtitle={`Valores realizados por categoria e subcategoria · ${label}`}
        actions={
          <div role="radiogroup" aria-label="Tipo de movimentação" className="flex rounded-full border border-edge p-0.5 text-xs">
            {(
              [
                { v: 'saida', l: 'Saídas' },
                { v: 'entrada', l: 'Entradas' },
              ] as const
            ).map((o) => (
              <button
                key={o.v}
                type="button"
                role="radio"
                aria-checked={tipo === o.v}
                onClick={() => setTipo(o.v)}
                className={cn('h-7 rounded-full px-3', tipo === o.v ? 'bg-white text-ink' : 'text-muted hover:text-fg')}
              >
                {o.l}
              </button>
            ))}
          </div>
        }
      />
      {q.isLoading ? (
        <TableSkeleton rows={5} />
      ) : q.isError ? (
        <QueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState title={tipo === 'saida' ? 'Nenhuma saída no período' : 'Nenhuma entrada no período'} />
      ) : (
        <Table aria-label="Fluxo de caixa por categoria">
          <THead>
            <tr>
              <TH>Categoria</TH>
              <TH align="right">Valor</TH>
              <TH align="right">% do total</TH>
            </tr>
          </THead>
          <TBody>
            {groups.map((g) => {
              const isOpen = open.has(g.name)
              return (
                <Fragment key={g.name}>
                  <tr className="border-b border-line">
                    <TD className="whitespace-nowrap">
                      {g.subs.length ? (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => toggle(g.name)}
                          className="inline-flex items-center gap-1.5 font-medium text-fg hover:text-white"
                        >
                          <ChevronRight size={14} className={cn('text-muted transition-transform', isOpen && 'rotate-90')} />
                          {g.name}
                        </button>
                      ) : (
                        <span className="pl-[20px] font-medium">{g.name}</span>
                      )}
                    </TD>
                    <TD numeric className={cn('font-medium', tipo === 'saida' ? 'text-negative' : 'text-positive')}>
                      {formatBRL(g.total)}
                    </TD>
                    <TD numeric className="text-muted">
                      {total ? formatPercent(g.total / total) : '—'}
                    </TD>
                  </tr>
                  {isOpen &&
                    g.subs.map((s) => (
                      <tr key={`${g.name}:${s.name}`} className="border-b border-line/50 text-[13px]">
                        <TD className="whitespace-nowrap pl-12 text-muted">{s.name}</TD>
                        <TD numeric className="text-fg/80">
                          {formatBRL(s.total)}
                        </TD>
                        <TD numeric className="text-muted">
                          {total ? formatPercent(s.total / total) : '—'}
                        </TD>
                      </tr>
                    ))}
                </Fragment>
              )
            })}
          </TBody>
          <TFoot>
            <tr>
              <TD className="font-semibold">Total</TD>
              <TD numeric className="font-semibold">
                {formatBRL(total)}
              </TD>
              <TD />
            </tr>
          </TFoot>
        </Table>
      )}
    </Card>
  )
}
