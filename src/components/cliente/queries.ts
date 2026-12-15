import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap, useActiveCompanyId } from '@/hooks/useSupabaseQuery'
import type { AccountPayableView, BudgetItem, ClientCashView, ClientView, CostCenter, ObraCost } from '@/lib/types'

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
    custos_j1: num(c.custos_j1),
    custo_total_obra: c.custo_total_obra === undefined || c.custo_total_obra === null ? num(c.total_saidas) : num(c.custo_total_obra),
    status: c.status ?? (c.active ? 'ativo' : 'inativo'),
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

/** Custos da J1 na obra (obra_costs_view) — não abatem o caixa do cliente. */
export function useObraCosts(clientId: string | undefined) {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: ['obra_costs_view', companyId, clientId ?? ''],
    enabled: !!clientId && !!companyId,
    queryFn: async () => {
      const rows = unwrap<ObraCost[]>(
        await supabase.from('obra_costs_view').select('*').eq('company_id', companyId!).eq('client_id', clientId!),
      )
      const r = rows?.[0]
      if (!r) return null
      return {
        ...r,
        total_caixinha_saidas: num(r.total_caixinha_saidas),
        total_custos_j1: num(r.total_custos_j1),
        custos_j1_pagos: num(r.custos_j1_pagos),
        custo_total_obra: num(r.custo_total_obra),
        total_aportes: num(r.total_aportes),
      }
    },
  })
}

export type ObraPayable = AccountPayableView & {
  party_id?: string | null
  client_id?: string | null
  cost_center_id?: string | null
  business_unit_id?: string | null
}

/** Contas a pagar da J1 alocadas na obra (client_id da obra ou centro de custo da obra). */
export function useObraPayables(clientId: string | undefined) {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: ['accounts_payable_view', 'obra', companyId, clientId ?? ''],
    enabled: !!clientId && !!companyId,
    queryFn: async () => {
      const centers =
        unwrap<Pick<CostCenter, 'id'>[]>(
          await supabase.from('cost_centers').select('id').eq('company_id', companyId!).eq('client_id', clientId!),
        ) ?? []
      const ors = [`client_id.eq.${clientId}`]
      if (centers.length) ors.push(`cost_center_id.in.(${centers.map((c) => c.id).join(',')})`)
      const rows =
        unwrap<ObraPayable[]>(
          await supabase
            .from('accounts_payable_view')
            .select('*')
            .eq('company_id', companyId!)
            .or(ors.join(','))
            .order('due_date', { ascending: true }),
        ) ?? []
      return rows.map((r) => ({ ...r, amount: num(r.amount), paid_amount: r.paid_amount === null ? null : num(r.paid_amount) }))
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
      qc.invalidateQueries({ queryKey: ['obra_costs_view'] }),
      qc.invalidateQueries({ queryKey: ['cadastros'] }),
      qc.invalidateQueries({ queryKey: ['rpc', 'rpc_company_dashboard'] }),
    ])
  }, [qc])
}
