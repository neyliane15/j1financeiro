import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap, useActiveCompanyId } from '@/hooks/useSupabaseQuery'
import type { BudgetItem, ClientCashView, ClientView } from '@/lib/types'

/** Todas incluem o companyId da empresa ativa (o admin alterna entre empresas). */
export const clienteKeys = {
  clients: (companyId: string | null) => ['clients_view', companyId] as const,
  cash: (companyId: string | null, clientId: string) => ['client_cash_view', companyId, clientId] as const,
  budget: (companyId: string | null, clientId: string) => ['budget_items', companyId, clientId] as const,
}

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Normaliza colunas numeric (podem chegar como string do PostgREST). */
function normalizeClient(c: ClientView): ClientView {
  return {
    ...c,
    total_entradas: num(c.total_entradas),
    total_saidas: num(c.total_saidas),
    saldo: num(c.saldo),
    total_orcado: num(c.total_orcado),
    total_comprado: num(c.total_comprado),
  }
}

/** Lista de clientes/obras (clients_view) ordenada por nome. */
export function useClients() {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: clienteKeys.clients(companyId),
    enabled: !!companyId,
    queryFn: async () => {
      const rows = unwrap<ClientView[]>(
        await supabase.from('clients_view').select('*').eq('company_id', companyId!).order('name'),
      )
      return (rows ?? []).map(normalizeClient)
    },
  })
}

/** Lançamentos do caixa do cliente, na ordem do saldo acumulado. */
export function useClientCash(clientId: string | undefined) {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: clienteKeys.cash(companyId, clientId ?? ''),
    enabled: !!clientId && !!companyId,
    queryFn: async () => {
      const rows = unwrap<ClientCashView[]>(
        await supabase
          .from('client_cash_view')
          .select('*')
          .eq('company_id', companyId!)
          .eq('client_id', clientId!)
          .order('entry_date', { ascending: true })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true }),
      )
      return (rows ?? []).map((r) => ({
        ...r,
        amount: num(r.amount),
        entrada: num(r.entrada),
        saida: num(r.saida),
        valor: num(r.valor),
        caixa: num(r.caixa),
      }))
    },
  })
}

/** Itens de orçamento do cliente. */
export function useBudgetItems(clientId: string | undefined) {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: clienteKeys.budget(companyId, clientId ?? ''),
    enabled: !!clientId && !!companyId,
    queryFn: async () => {
      const rows = unwrap<BudgetItem[]>(
        await supabase
          .from('budget_items')
          .select('*')
          .eq('company_id', companyId!)
          .eq('client_id', clientId!)
          .order('item_date', { ascending: true })
          .order('created_at', { ascending: true }),
      )
      return (rows ?? []).map((r) => ({
        ...r,
        quantity: num(r.quantity),
        unit_price: num(r.unit_price),
        total: num(r.total),
      }))
    },
  })
}

/**
 * Invalida tudo que depende de caixa/orçamento do cliente
 * (lista de clientes, caixa, orçamento e o dashboard da empresa).
 */
export function useInvalidateCliente() {
  const qc = useQueryClient()
  return useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['clients_view'] }),
      qc.invalidateQueries({ queryKey: ['client_cash_view'] }),
      qc.invalidateQueries({ queryKey: ['budget_items'] }),
      qc.invalidateQueries({ queryKey: ['rpc', 'rpc_company_dashboard'] }),
    ])
  }, [qc])
}
