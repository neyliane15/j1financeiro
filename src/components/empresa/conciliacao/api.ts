import { useMemo } from 'react'
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap } from '@/hooks/useSupabaseQuery'
import type {
  BankAccountBalance,
  BankStatementLine,
  BankTransfer,
  ReconciliationKind,
  ReconciliationSuggestion,
} from '@/lib/types'
import { FINANCE_KEYS, num } from '../shared'

/** Chaves de cache da conciliação (invalidadas junto com as financeiras). */
export const RECON_KEYS: QueryKey[] = [
  ['bank_statement_lines'],
  ['bank_account_balances_view'],
  ['rpc_reconciliation_suggestions'],
  ['bank_transfers'],
  ['recon'],
]
export const ALL_RECON_KEYS: QueryKey[] = [...FINANCE_KEYS, ...RECON_KEYS]

export function useInvalidateRecon() {
  const qc = useQueryClient()
  return () => Promise.all(ALL_RECON_KEYS.map((k) => qc.invalidateQueries({ queryKey: k })))
}

export const KIND_LABEL: Record<ReconciliationKind, string> = {
  payable: 'Conta a pagar',
  receivable: 'Conta a receber',
  cash_transaction: 'Lançamento avulso',
  transfer: 'Transferência',
}

export function useBalances() {
  const { activeCompanyId } = useAuth()
  return useQuery({
    queryKey: ['bank_account_balances_view', { companyId: activeCompanyId }],
    enabled: !!activeCompanyId,
    queryFn: async () => {
      const rows = unwrap<BankAccountBalance[]>(
        await supabase
          .from('bank_account_balances_view')
          .select('*')
          .eq('company_id', activeCompanyId!)
          .order('name'),
      )
      return rows.map((r) => ({
        ...r,
        saldo_sistema: num(r.saldo_sistema),
        saldo_extrato: num(r.saldo_extrato),
        diferenca: num(r.diferenca),
        linhas_pendentes: num(r.linhas_pendentes),
      })) as (BankAccountBalance & { active?: boolean })[]
    },
  })
}

export function useStatementLines(accountId: string | null) {
  const { activeCompanyId } = useAuth()
  return useQuery({
    queryKey: ['bank_statement_lines', accountId, { companyId: activeCompanyId }],
    enabled: !!activeCompanyId && !!accountId,
    queryFn: async () => {
      const rows = unwrap<BankStatementLine[]>(
        await supabase
          .from('bank_statement_lines')
          .select('*')
          .eq('company_id', activeCompanyId!)
          .eq('bank_account_id', accountId!)
          .order('line_date', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(2000),
      )
      return rows.map((r) => ({ ...r, amount: num(r.amount), balance: r.balance === null ? null : num(r.balance) }))
    },
  })
}

/** Sugestões por linha (ordenadas por score desc). */
export function useSuggestions(accountId: string | null) {
  const q = useQuery({
    queryKey: ['rpc_reconciliation_suggestions', accountId],
    enabled: !!accountId,
    queryFn: async () =>
      unwrap<ReconciliationSuggestion[]>(
        await supabase.rpc('rpc_reconciliation_suggestions', { p_bank_account_id: accountId }),
      ),
  })
  const byLine = useMemo(() => {
    const m = new Map<string, ReconciliationSuggestion[]>()
    for (const s of q.data ?? []) {
      const list = m.get(s.line_id) ?? []
      list.push({ ...s, amount: num(s.amount), score: num(s.score) })
      m.set(s.line_id, list)
    }
    for (const list of m.values()) list.sort((a, b) => b.score - a.score)
    return m
  }, [q.data])
  return { ...q, byLine }
}

export interface MatchedInfo {
  description: string
  date: string | null
  party: string | null
}

/** Descrição dos registros casados nas linhas conciliadas. */
export function useMatchedInfo(lines: BankStatementLine[] | undefined) {
  const { activeCompanyId } = useAuth()
  const ids = useMemo(() => {
    const by: Record<ReconciliationKind, string[]> = { payable: [], receivable: [], cash_transaction: [], transfer: [] }
    for (const l of lines ?? []) if (l.status === 'conciliado' && l.matched_kind && l.matched_id) by[l.matched_kind].push(l.matched_id)
    return by
  }, [lines])
  const key = JSON.stringify(ids)
  return useQuery({
    queryKey: ['recon', 'matched', key, { companyId: activeCompanyId }],
    enabled: !!activeCompanyId && Object.values(ids).some((v) => v.length),
    queryFn: async () => {
      const out = new Map<string, MatchedInfo>()
      const tasks: Promise<void>[] = []
      if (ids.payable.length)
        tasks.push(
          (async () => {
            const r = unwrap<{ id: string; description: string; supplier: string | null; paid_date: string | null }[]>(
              await supabase.from('accounts_payable').select('id,description,supplier,paid_date').in('id', ids.payable),
            )
            for (const x of r) out.set(`payable:${x.id}`, { description: x.description, date: x.paid_date, party: x.supplier })
          })(),
        )
      if (ids.receivable.length)
        tasks.push(
          (async () => {
            const r = unwrap<{ id: string; description: string; customer: string | null; received_date: string | null }[]>(
              await supabase.from('accounts_receivable').select('id,description,customer,received_date').in('id', ids.receivable),
            )
            for (const x of r) out.set(`receivable:${x.id}`, { description: x.description, date: x.received_date, party: x.customer })
          })(),
        )
      if (ids.cash_transaction.length)
        tasks.push(
          (async () => {
            const r = unwrap<{ id: string; description: string; transaction_date: string }[]>(
              await supabase.from('cash_transactions').select('id,description,transaction_date').in('id', ids.cash_transaction),
            )
            for (const x of r) out.set(`cash_transaction:${x.id}`, { description: x.description, date: x.transaction_date, party: null })
          })(),
        )
      if (ids.transfer.length)
        tasks.push(
          (async () => {
            const r = unwrap<BankTransfer[]>(await supabase.from('bank_transfers').select('*').in('id', ids.transfer))
            for (const x of r)
              out.set(`transfer:${x.id}`, { description: x.description || 'Transferência entre contas', date: x.transfer_date, party: null })
          })(),
        )
      await Promise.all(tasks)
      return out
    },
  })
}

export async function reconcileLine(lineId: string, kind: ReconciliationKind, recordId: string) {
  return unwrap(
    await supabase
      .from('bank_statement_lines')
      .update({ status: 'conciliado', matched_kind: kind, matched_id: recordId })
      .eq('id', lineId),
  )
}

export async function setLineStatus(lineId: string, status: 'pendente' | 'ignorado') {
  return unwrap(
    await supabase
      .from('bank_statement_lines')
      .update({ status, matched_kind: null, matched_id: null })
      .eq('id', lineId),
  )
}

/**
 * Escolhe as sugestões aceitas por "Conciliar automaticamente": para cada linha pendente,
 * a melhor sugestão se tiver a MESMA data (o valor já é exato), sem empate no topo
 * e sem disputar o mesmo registro com outra linha.
 */
export function pickAutoMatches(
  lines: { id: string; line_date: string; status: string }[],
  byLine: Map<string, ReconciliationSuggestion[]>,
): { lineId: string; kind: ReconciliationKind; recordId: string }[] {
  const picks: { lineId: string; kind: ReconciliationKind; recordId: string }[] = []
  const claimed = new Map<string, number>()
  const candidates: { lineId: string; s: ReconciliationSuggestion }[] = []
  for (const l of lines) {
    if (l.status !== 'pendente') continue
    const sug = byLine.get(l.id) ?? []
    if (!sug.length) continue
    const top = sug[0]
    if (sug[1] && sug[1].score === top.score) continue
    if (top.record_date !== l.line_date) continue
    candidates.push({ lineId: l.id, s: top })
    const k = `${top.kind}:${top.record_id}`
    claimed.set(k, (claimed.get(k) ?? 0) + 1)
  }
  for (const c of candidates) {
    const k = `${c.s.kind}:${c.s.record_id}`
    if ((claimed.get(k) ?? 0) > 1) continue
    picks.push({ lineId: c.lineId, kind: c.s.kind as ReconciliationKind, recordId: c.s.record_id })
  }
  return picks
}
