import { Link } from 'react-router-dom'
import { HardHat, Info, Plus } from 'lucide-react'
import { Card, CardHeader } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { StatusBadge } from '@/components/ui/Badge'
import { PageSpinner } from '@/components/ui/Spinner'
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/Table'
import { formatBRL, formatDate } from '@/lib/format'
import type { ClientView } from '@/lib/types'
import { MiniKpi } from './MiniKpi'
import { QueryError } from './QueryError'
import { useObraCosts, useObraPayables } from './queries'

/**
 * Aba "Custos J1 na obra": contas a pagar da J1 alocadas na obra (centro de custo / obra).
 * Esses custos NÃO abatem o caixa do cliente — apenas compõem o custo total da obra.
 */
export function CustosJ1Panel({ client, saidasCaixinha }: { client: ClientView; saidasCaixinha: number }) {
  const costs = useObraCosts(client.id)
  const payables = useObraPayables(client.id)
  const rows = payables.data ?? []

  const totalJ1 = costs.data?.total_custos_j1 ?? rows.reduce((s, r) => s + r.amount, 0)
  const pagosJ1 = costs.data?.custos_j1_pagos ?? rows.reduce((s, r) => s + (r.paid ?? 0), 0)
  const saidas = costs.data?.total_caixinha_saidas ?? saidasCaixinha
  const custoTotal = costs.data?.custo_total_obra ?? saidas + totalJ1
  const aportes = costs.data?.total_aportes ?? client.total_entradas

  return (
    <Card>
      <CardHeader
        title="Custos J1 na obra"
        subtitle="Mão de obra própria e serviços terceirizados pagos pela J1 para esta obra"
        actions={
          <Link
            to="/empresa/contas-pagar"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-edge px-4 text-sm font-medium text-fg transition-colors hover:bg-hover"
          >
            <Plus size={15} /> Lançar em Contas a Pagar
          </Link>
        }
      />
      <p className="mb-4 flex items-start gap-2 rounded-sub border border-brand/30 bg-brand-soft px-3 py-2 text-xs text-fg">
        <Info size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
        <span>
          Estes custos são pagos com dinheiro da J1 e <strong>não abatem o caixa do cliente</strong>. Eles entram apenas no{' '}
          <strong>custo total da obra</strong> (saídas da caixinha + custos J1). Para lançar, use Contas a Pagar (ou um
          lançamento avulso de saída no Fluxo de Caixa) com o centro de custo desta obra.
        </span>
      </p>
      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MiniKpi tone="red" label="Saídas da caixinha" value={formatBRL(saidas)} hint="Pagas com o dinheiro do cliente" />
        <MiniKpi tone="yellow" label="Custos J1" value={formatBRL(totalJ1)} hint={`${formatBRL(pagosJ1)} já pagos`} />
        <MiniKpi tone="brand" label="Custo total da obra" value={formatBRL(custoTotal)} hint="Caixinha + custos J1" />
        <MiniKpi tone="green" label="Aportes do cliente" value={formatBRL(aportes)} valueClass="text-positive" />
      </div>

      {payables.isError ? (
        <QueryError error={payables.error} onRetry={() => void payables.refetch()} />
      ) : payables.isLoading ? (
        <PageSpinner />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<HardHat size={22} />}
          title="Nenhum custo J1 nesta obra"
          description="Contas a pagar e lançamentos avulsos de saída com o centro de custo desta obra aparecem aqui."
        />
      ) : (
        <Table aria-label="Custos J1 na obra">
          <THead>
            <tr>
              <TH>Data</TH>
              <TH>Origem</TH>
              <TH>Fornecedor</TH>
              <TH>Descrição</TH>
              <TH>Categoria</TH>
              <TH>Status</TH>
              <TH>Pago em</TH>
              <TH align="right">Valor</TH>
            </tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={`${r.origem}-${r.id}`}>
                <TD className="whitespace-nowrap tabular-nums">{formatDate(r.date)}</TD>
                <TD className="whitespace-nowrap text-muted">{r.origem === 'pagar' ? 'Conta a pagar' : 'Avulso'}</TD>
                <TD className="whitespace-nowrap">{r.supplier || <span className="text-muted">—</span>}</TD>
                <TD className="min-w-[180px]">{r.description}</TD>
                <TD className="whitespace-nowrap">{r.category_name || <span className="text-muted">—</span>}</TD>
                <TD>
                  <StatusBadge status={r.status} />
                </TD>
                <TD className="whitespace-nowrap tabular-nums">{r.paid_date ? formatDate(r.paid_date) : '—'}</TD>
                <TD numeric className="font-medium">
                  {formatBRL(r.amount)}
                </TD>
              </TR>
            ))}
          </TBody>
          <TFoot>
            <tr>
              <TD colSpan={7} className="text-muted">
                Total custos J1
              </TD>
              <TD numeric>{formatBRL(totalJ1)}</TD>
            </tr>
          </TFoot>
        </Table>
      )}
    </Card>
  )
}
