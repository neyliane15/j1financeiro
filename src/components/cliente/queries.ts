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
    kind: c.kind ?? 'obra',
  }
}

/** Cliente de obra (aparece na Caixa da Obra); projetos ficam só em Cadastros → Clientes. */
export const isObra = (c: { kind?: string | null }) => (c.kind ?? 'obra') === 'obra'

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

/**
 * Custos da J1 alocados na obra = contas a pagar + lançamentos avulsos de SAÍDA com o centro de custo
 * (kind 'obra') desta obra — mesma regra de obra_costs_view.total_custos_j1.
 */
export interface ObraCostRow {
  id: string
  origem: 'pagar' | 'avulso'
  date: string
  supplier: string | null
  description: string
  category_name: string | null
  status: string
  paid_date: string | null
  /** valor considerado no custo (conta: valor; avulso: valor) */
  amount: number
  /** valor pago (conta paga: paid_amount ?? amount; avulso: amount) */
  paid: number | null
}

export function useObraPayables(clientId: string | undefined) {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: ['accounts_payable_view', 'obra', companyId, clientId ?? ''],
    enabled: !!clientId && !!companyId,
    queryFn: async (): Promise<ObraCostRow[]> => {
      const centers =
        unwrap<Pick<CostCenter, 'id'>[]>(
          await supabase
            .from('cost_centers')
            .select('id')
            .eq('company_id', companyId!)
            .eq('client_id', clientId!)
            .eq('kind', 'obra'),
        ) ?? []
      if (!centers.length) return []
      const ids = centers.map((c) => c.id)
      const [p, t] = await Promise.all([
        supabase
          .from('accounts_payable_view')
          .select('*')
          .eq('company_id', companyId!)
          .in('cost_center_id', ids)
          .order('due_date', { ascending: true }),
        supabase
          .from('cash_transactions')
          .select('id, transaction_date, description, amount, supplier, categories(name)')
          .eq('company_id', companyId!)
          .eq('type', 'saida')
          .in('cost_center_id', ids)
          .order('transaction_date', { ascending: true }),
      ])
      const pays = (unwrap<ObraPayable[]>(p) ?? []).map<ObraCostRow>((r) => ({
        id: r.id,
        origem: 'pagar',
        date: r.due_date,
        supplier: r.supplier ?? null,
        description: r.description,
        category_name: r.category_name ?? null,
        status: r.status,
        paid_date: r.paid_date ?? null,
        amount: num(r.amount),
        paid: r.paid_date ? num(r.paid_amount ?? r.amount) : null,
      }))
      type Tx = {
        id: string
        transaction_date: string
        description: string
        amount: number
        supplier: string | null
        categories: { name: string } | null
      }
      const txs = (unwrap<Tx[]>(t) ?? []).map<ObraCostRow>((r) => ({
        id: r.id,
        origem: 'avulso',
        date: r.transaction_date,
        supplier: r.supplier,
        description: r.description,
        category_name: r.categories?.name ?? null,
        status: 'pago',
        paid_date: r.transaction_date,
        amount: num(r.amount),
        paid: num(r.amount),
      }))
      return [...pays, ...txs].sort((a, b) => a.date.localeCompare(b.date))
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
