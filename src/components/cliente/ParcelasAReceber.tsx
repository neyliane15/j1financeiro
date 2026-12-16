import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Badge, Card, CardHeader, Table, TBody, TD, TH, THead, TR } from '@/components/ui'
import { useTable } from '@/hooks/useSupabaseQuery'
import { formatBRL, formatDate } from '@/lib/format'
import type { AccountReceivableView } from '@/lib/types'

/**
 * Parcelas da Caixa da Obra lançadas no Contas a Receber e ainda não recebidas.
 * Cada uma entra no caixa da obra quando for recebida lá.
 */
export function ParcelasAReceber({ clientId }: { clientId: string }) {
  const q = useTable<AccountReceivableView>('accounts_receivable_view', {
    key: ['accounts_receivable_view', 'caixa-obra', clientId],
    eq: { client_id: clientId },
    order: [{ column: 'due_date' }, { column: 'description' }],
  })
  const rows = (q.data ?? []).filter((r) => r.client_cash_category && !r.received_date)
  if (!rows.length) return null
  const total = rows.reduce((s, r) => s + Number(r.amount), 0)
  return (
    <Card className="mt-4">
      <CardHeader
        title="Parcelas a receber"
        subtitle={`${rows.length} parcela(s) · ${formatBRL(total)} — entram no caixa quando recebidas no Contas a Receber`}
        actions={
          <Link
            to="/empresa/contas-receber"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline"
          >
            Abrir Contas a Receber <ArrowRight size={14} aria-hidden="true" />
          </Link>
        }
      />
      <Table aria-label="Parcelas a receber">
        <THead>
          <tr>
            <TH>Vencimento</TH>
            <TH>Descrição</TH>
            <TH align="right">Valor</TH>
            <TH align="center">Status</TH>
          </tr>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.id}>
              <TD className="whitespace-nowrap tabular-nums">{formatDate(r.due_date)}</TD>
              <TD>{r.description}</TD>
              <TD numeric>{formatBRL(Number(r.amount))}</TD>
              <TD align="center">
                <Badge variant={r.status === 'vencido' ? 'vencido' : 'pendente'} />
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  )
}
