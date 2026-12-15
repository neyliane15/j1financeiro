import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link2, Search } from 'lucide-react'
import { Badge, Button, Input, Modal, Switch, Table, TBody, TD, TH, THead, TR, cn, useToast } from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate } from '@/lib/format'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap } from '@/hooks/useSupabaseQuery'
import type { BankStatementLine, BankTransfer, ReconciliationKind } from '@/lib/types'
import { friendlyError, num } from '../shared'
import { addDaysISO } from '../due'
import { KIND_LABEL, reconcileLine, useInvalidateRecon } from './api'

interface Candidate {
  kind: ReconciliationKind
  id: string
  date: string
  description: string
  party: string | null
  amount: number
  /** conta em aberto (será baixada na data da linha ao conciliar) */
  open: boolean
  bankAccountId: string | null
}

/**
 * Busca manual: lista lançamentos do mesmo sentido (débito/crédito) ainda não conciliados.
 * Contas em aberto também aparecem — ao conciliar, a conta é baixada com a data e o valor da linha.
 */
export function ManualMatchModal({
  line,
  accountNames,
  onClose,
}: {
  line: BankStatementLine
  accountNames: Map<string, string>
  onClose: () => void
}) {
  const toast = useToast()
  const { activeCompanyId } = useAuth()
  const invalidate = useInvalidateRecon()
  const [search, setSearch] = useState('')
  const [sameValue, setSameValue] = useState(true)
  const [anyDate, setAnyDate] = useState(false)
  const [saving, setSaving] = useState<string | null>(null)
  const debit = line.amount < 0
  const abs = Math.abs(line.amount)
  const from = addDaysISO(line.line_date, -30)
  const to = addDaysISO(line.line_date, 30)

  const q = useQuery({
    queryKey: ['recon', 'manual', line.id, anyDate, { companyId: activeCompanyId }],
    enabled: !!activeCompanyId,
    queryFn: async () => {
      const cid = activeCompanyId!
      const matched = unwrap<{ matched_kind: ReconciliationKind; matched_id: string; bank_account_id: string }[]>(
        await supabase
          .from('bank_statement_lines')
          .select('matched_kind,matched_id,bank_account_id')
          .eq('company_id', cid)
          .eq('status', 'conciliado'),
      )
      const used = new Set(
        matched
          .filter((m) => m.matched_kind !== 'transfer' || m.bank_account_id === line.bank_account_id)
          .map((m) => `${m.matched_kind}:${m.matched_id}`),
      )
      const out: Candidate[] = []
      const [lo, hi] = anyDate ? ['1900-01-01', '2999-12-31'] : [from, to]

      if (debit) {
        const p = unwrap<
          { id: string; description: string; supplier: string | null; amount: number; paid_amount: number | null; paid_date: string | null; due_date: string; bank_account_id: string | null }[]
        >(
          await supabase
              .from('accounts_payable')
              .select('id,description,supplier,amount,paid_amount,paid_date,due_date,bank_account_id')
              .eq('company_id', cid)
            .gte('due_date', lo)
            .lte('due_date', hi)
            .limit(500),
        )
        for (const x of p)
          out.push({
            kind: 'payable',
            id: x.id,
            date: x.paid_date ?? x.due_date,
            description: x.description,
            party: x.supplier,
            amount: num(x.paid_amount ?? x.amount),
            open: !x.paid_date,
            bankAccountId: x.bank_account_id,
          })
      } else {
        const r = unwrap<
          { id: string; description: string; customer: string | null; amount: number; received_amount: number | null; received_date: string | null; due_date: string; bank_account_id: string | null }[]
        >(
          await supabase
              .from('accounts_receivable')
              .select('id,description,customer,amount,received_amount,received_date,due_date,bank_account_id')
              .eq('company_id', cid)
            .gte('due_date', lo)
            .lte('due_date', hi)
            .limit(500),
        )
        for (const x of r)
          out.push({
            kind: 'receivable',
            id: x.id,
            date: x.received_date ?? x.due_date,
            description: x.description,
            party: x.customer,
            amount: num(x.received_amount ?? x.amount),
            open: !x.received_date,
            bankAccountId: x.bank_account_id,
          })
      }
      const t = unwrap<{ id: string; description: string; amount: number; transaction_date: string; bank_account_id: string | null }[]>(
        await supabase
            .from('cash_transactions')
            .select('id,description,amount,transaction_date,bank_account_id')
            .eq('company_id', cid)
            .eq('type', debit ? 'saida' : 'entrada')
            .gte('transaction_date', lo)
            .lte('transaction_date', hi)
            .limit(500),
      )
      for (const x of t)
        out.push({
          kind: 'cash_transaction',
          id: x.id,
          date: x.transaction_date,
          description: x.description,
          party: null,
          amount: num(x.amount),
          open: false,
          bankAccountId: x.bank_account_id,
        })
      const tr = unwrap<BankTransfer[]>(
        await supabase
            .from('bank_transfers')
            .select('*')
            .eq('company_id', cid)
            .eq(debit ? 'from_account_id' : 'to_account_id', line.bank_account_id)
            .gte('transfer_date', lo)
            .lte('transfer_date', hi)
            .limit(500),
      )
      for (const x of tr)
        out.push({
          kind: 'transfer',
          id: x.id,
          date: x.transfer_date,
          description: x.description || 'Transferência entre contas',
          party: debit
            ? `Para ${accountNames.get(x.to_account_id) ?? 'outra conta'}`
            : `De ${accountNames.get(x.from_account_id) ?? 'outra conta'}`,
          amount: num(x.amount),
          open: false,
          bankAccountId: line.bank_account_id,
        })
      return out.filter(
        (c) =>
          !used.has(`${c.kind}:${c.id}`) &&
          // lançamento de outra conta bancária não pode ser casado aqui
          (!c.bankAccountId || c.bankAccountId === line.bank_account_id),
      )
    },
  })

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (q.data ?? [])
      .filter((c) => !sameValue || Math.abs(c.amount - abs) < 0.005)
      .filter((c) => !s || `${c.description} ${c.party ?? ''}`.toLowerCase().includes(s))
      .sort((a, b) => {
        const da = Math.abs(new Date(a.date).getTime() - new Date(line.line_date).getTime())
        const db = Math.abs(new Date(b.date).getTime() - new Date(line.line_date).getTime())
        return Math.abs(a.amount - abs) - Math.abs(b.amount - abs) || da - db
      })
  }, [q.data, search, sameValue, abs, line.line_date])

  async function choose(c: Candidate) {
    setSaving(`${c.kind}:${c.id}`)
    try {
      if (c.open) {
        // conta em aberto: baixa com a data e o valor da linha, na conta da linha
        const table = c.kind === 'payable' ? 'accounts_payable' : 'accounts_receivable'
        const patch =
          c.kind === 'payable'
            ? { paid_date: line.line_date, paid_amount: abs, bank_account_id: line.bank_account_id }
            : { received_date: line.line_date, received_amount: abs, bank_account_id: line.bank_account_id }
        unwrap(await supabase.from(table).update(patch).eq('id', c.id))
      }
      await reconcileLine(line.id, c.kind, c.id)
      await invalidate()
      toast.success(c.open ? 'Conta baixada e conciliada.' : 'Linha conciliada.')
      onClose()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setSaving(null)
    }
  }

  return (
    <Modal
      open
      size="xl"
      onClose={saving ? () => {} : onClose}
      title="Buscar lançamento"
      description={
        <>
          {formatDate(line.line_date)} · {line.description} ·{' '}
          <span className={cn('font-medium', debit ? 'text-negative' : 'text-positive')}>{formatBRL(line.amount)}</span>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input
          aria-label="Buscar lançamento"
          placeholder="Descrição, fornecedor, cliente..."
          leftIcon={<Search size={16} />}
          containerClassName="min-w-[220px] flex-1"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Switch checked={sameValue} onChange={setSameValue} label="Mesmo valor" />
        <Switch checked={anyDate} onChange={setAnyDate} label="Qualquer data (sem limite de ±30 dias)" />
      </div>
      {q.isLoading ? (
        <p className="py-8 text-center text-sm text-muted">Carregando…</p>
      ) : q.isError ? (
        <p className="py-8 text-center text-sm text-negative">{friendlyError(q.error)}</p>
      ) : filtered.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">
          Nenhum lançamento encontrado. {sameValue ? 'Desmarque “Mesmo valor” ou ' : ''}use “Criar lançamento”.
        </p>
      ) : (
        <div className="max-h-[50vh] overflow-y-auto">
          <Table aria-label="Lançamentos candidatos">
            <THead>
              <tr>
                <TH>Data</TH>
                <TH>Tipo</TH>
                <TH>Descrição</TH>
                <TH align="right">Valor</TH>
                <TH />
              </tr>
            </THead>
            <TBody>
              {filtered.slice(0, 200).map((c) => (
                <TR key={`${c.kind}:${c.id}`}>
                  <TD className="whitespace-nowrap tabular-nums">{formatDate(c.date)}</TD>
                  <TD className="whitespace-nowrap">
                    {KIND_LABEL[c.kind]}
                    {c.open && (
                      <Badge variant="pendente" className="ml-2">
                        Em aberto
                      </Badge>
                    )}
                  </TD>
                  <TD className="min-w-[200px]">
                    <p className="font-medium">{c.description}</p>
                    {c.party && <p className="text-xs text-muted">{c.party}</p>}
                  </TD>
                  <TD numeric className={cn(Math.abs(c.amount - abs) >= 0.005 && 'text-yellow')}>
                    {formatBRL(c.amount)}
                  </TD>
                  <TD align="right">
                    <Button
                      size="sm"
                      variant="light"
                      className="h-8 px-3"
                      icon={<Link2 size={14} />}
                      loading={saving === `${c.kind}:${c.id}`}
                      disabled={!!saving}
                      aria-label={`Conciliar com ${c.description}`}
                      onClick={() => void choose(c)}
                    >
                      {c.open ? (debit ? 'Pagar e conciliar' : 'Receber e conciliar') : 'Conciliar'}
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </Modal>
  )
}
