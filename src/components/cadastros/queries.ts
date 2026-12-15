import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap, useActiveCompanyId } from '@/hooks/useSupabaseQuery'
import type { BankAccount, BusinessUnit, CostCenter, Party, PartyType } from '@/lib/types'

/** Chaves de cache dos cadastros (sempre com a empresa ativa). */
export const cadastrosKeys = {
  parties: (companyId: string | null) => ['cadastros', 'parties', companyId] as const,
  units: (companyId: string | null) => ['cadastros', 'business_units', companyId] as const,
  banks: (companyId: string | null) => ['cadastros', 'bank_accounts', companyId] as const,
  centers: (companyId: string | null) => ['cadastros', 'cost_centers', companyId] as const,
  paidByParty: (companyId: string | null, year: number) => ['cadastros', 'paid_by_party', companyId, year] as const,
}

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Todos os cadastros (parties) da empresa ativa; filtre por tipo no componente. */
export function useParties() {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: cadastrosKeys.parties(companyId),
    enabled: !!companyId,
    queryFn: async () =>
      unwrap<Party[]>(await supabase.from('parties').select('*').eq('company_id', companyId!).order('name')) ?? [],
  })
}

/** Cadastros de um tipo (ou de vários). */
export function usePartiesOf(types?: PartyType | PartyType[]) {
  const q = useParties()
  const list = types === undefined ? null : Array.isArray(types) ? types : [types]
  const data = q.data ? (list ? q.data.filter((p) => list.includes(p.type)) : q.data) : undefined
  return { ...q, data }
}

export function useBusinessUnits() {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: cadastrosKeys.units(companyId),
    enabled: !!companyId,
    queryFn: async () =>
      unwrap<BusinessUnit[]>(
        await supabase.from('business_units').select('*').eq('company_id', companyId!).order('name'),
      ) ?? [],
  })
}

export function useBankAccounts() {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: cadastrosKeys.banks(companyId),
    enabled: !!companyId,
    queryFn: async () =>
      (
        unwrap<BankAccount[]>(
          await supabase.from('bank_accounts').select('*').eq('company_id', companyId!).order('name'),
        ) ?? []
      ).map((b) => ({ ...b, initial_balance: num(b.initial_balance) })),
  })
}

export function useCostCenters() {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: cadastrosKeys.centers(companyId),
    enabled: !!companyId,
    queryFn: async () =>
      unwrap<CostCenter[]>(
        await supabase
          .from('cost_centers')
          .select('*')
          .eq('company_id', companyId!)
          .order('kind')
          .order('name'),
      ) ?? [],
  })
}

/** Total pago no ano (accounts_payable_view: party_id + paid_date) por cadastro. */
export function usePaidByParty(year: number) {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: cadastrosKeys.paidByParty(companyId, year),
    enabled: !!companyId,
    queryFn: async () => {
      const rows =
        unwrap<{ party_id: string | null; paid_amount: number | null; amount: number }[]>(
          await supabase
            .from('accounts_payable_view')
            .select('party_id, paid_amount, amount')
            .eq('company_id', companyId!)
            .not('party_id', 'is', null)
            .gte('paid_date', `${year}-01-01`)
            .lte('paid_date', `${year}-12-31`),
        ) ?? []
      const map = new Map<string, { total: number; count: number }>()
      for (const r of rows) {
        if (!r.party_id) continue
        const cur = map.get(r.party_id) ?? { total: 0, count: 0 }
        cur.total += num(r.paid_amount ?? r.amount)
        cur.count += 1
        map.set(r.party_id, cur)
      }
      return map
    },
  })
}

/** Invalida os cadastros (e o que depende deles). */
export function useInvalidateCadastros() {
  const qc = useQueryClient()
  return useCallback(async () => {
    // as chaves de outras telas (ex.: seletor de unidade, conciliação) começam com o nome da tabela
    await Promise.all(
      ['cadastros', 'parties', 'business_units', 'bank_accounts', 'cost_centers', 'bank_account_balances_view', 'clients_view'].map(
        (k) => qc.invalidateQueries({ queryKey: [k] }),
      ),
    )
  }, [qc])
}
