import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { RpcArgs, RpcName, RpcReturns } from '@/lib/types'
import { useAuth } from '@/contexts/AuthContext'
import { useSelectedBusinessUnitId } from './useBusinessUnit'

/** Lança o erro do Supabase (para o React Query capturar) ou retorna os dados. */
export function unwrap<T>(res: { data: unknown; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

/** id da empresa ativa (empresa do perfil; para o admin, a selecionada no topo). */
export function useActiveCompanyId(): string | null {
  return useAuth().activeCompanyId
}

/**
 * Chama uma RPC de relatório tipada, SEMPRE com `p_company_id` = empresa ativa
 * (o backend só respeita p_company_id para admin; para os demais é inócuo)
 * e `p_business_unit_id` = unidade de negócio selecionada (null = Todas; V2 §1).
 * A unidade entra na queryKey. Ex.: useRpc('rpc_cash_flow', { p_start: start, p_end: end })
 */
export function useRpc<N extends RpcName>(
  name: N,
  args: Omit<RpcArgs[N], 'p_company_id' | 'p_business_unit_id'>,
  options?: { enabled?: boolean },
) {
  const companyId = useActiveCompanyId()
  const businessUnitId = useSelectedBusinessUnitId()
  return useQuery({
    queryKey: ['rpc', name, companyId, businessUnitId, args],
    queryFn: async () =>
      unwrap<RpcReturns[N]>(
        await supabase.rpc(name, { ...args, p_company_id: companyId, p_business_unit_id: businessUnitId }),
      ),
    enabled: (options?.enabled ?? true) && !!companyId,
  })
}

/**
 * Busca todas as linhas de uma tabela/view, com ordenação opcional e filtros eq simples.
 * Toda tabela/view usada aqui tem `company_id`: a consulta é SEMPRE filtrada pela empresa ativa
 * (obrigatório para o admin, cujo RLS libera todas as empresas) e a chave inclui o companyId.
 */
export function useTable<T>(
  table: string,
  opts: {
    key?: QueryKey
    select?: string
    order?: { column: string; ascending?: boolean }[]
    eq?: Record<string, string | number | boolean | null>
    /** filtros "in": { status: ['pendente','vencido'] } */
    in?: Record<string, readonly (string | number)[]>
    /** filtros de intervalo inclusivos: { due_date: ['2026-01-01','2026-06-30'] } */
    range?: Record<string, [string, string]>
    enabled?: boolean
  } = {},
) {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: [...(opts.key ?? [table, opts.select, opts.eq, opts.in, opts.range, opts.order]), { companyId }],
    enabled: (opts.enabled ?? true) && !!companyId,
    queryFn: async () => {
      let q = supabase.from(table).select(opts.select ?? '*').eq('company_id', companyId!)
      for (const [k, v] of Object.entries(opts.eq ?? {})) q = v === null ? q.is(k, null) : q.eq(k, v)
      for (const [k, vs] of Object.entries(opts.in ?? {})) q = q.in(k, vs as (string | number)[])
      for (const [k, [a, b]] of Object.entries(opts.range ?? {})) q = q.gte(k, a).lte(k, b)
      for (const o of opts.order ?? []) q = q.order(o.column, { ascending: o.ascending ?? true })
      return unwrap<T[]>(await q)
    },
  })
}

/**
 * Mutation genérica que invalida as chaves informadas ao concluir.
 * Ex.: const m = useInvalidatingMutation(async (v) => unwrap(await supabase.from('x').insert(v)), [['x']])
 */
export function useInvalidatingMutation<TVars, TData = unknown>(
  fn: (vars: TVars) => Promise<TData>,
  invalidate: QueryKey[],
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })))
    },
  })
}
