import { useCallback, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { BusinessUnit } from '@/lib/types'

/**
 * Unidade de negócio selecionada (CONTRATO_V2 §1).
 * - URL: `?unidade=<id>` (tem prioridade; permite compartilhar o link)
 * - localStorage `prumo.businessUnitId`: JSON `{ [companyId]: unitId }` (a escolha é por empresa)
 * - "Todas" = null
 */
export const BUSINESS_UNIT_STORAGE_KEY = 'prumo.businessUnitId'
export const BUSINESS_UNIT_PARAM = 'unidade'
/**
 * Pseudo-unidade "Sem unidade": só registros com business_unit_id nulo (ex.: lançamentos da V1).
 * O backend (0005) entende este uuid em p_business_unit_id. "Todas" (null) = unidades + sem unidade.
 */
export const NO_UNIT_ID = '00000000-0000-0000-0000-000000000000'

type FilterBuilder<B> = { eq: (col: string, v: string) => B; is: (col: string, v: null) => B }

/** Aplica o filtro de unidade numa consulta do PostgREST (null = Todas: sem filtro). */
export function applyUnitFilter<B extends FilterBuilder<B>>(b: B, unitId: string | null): B {
  if (!unitId) return b
  return unitId === NO_UNIT_ID ? b.is('business_unit_id', null) : b.eq('business_unit_id', unitId)
}

/** Filtro `eq` para useTable (null => is null). */
export function unitEq(unitId: string | null): Record<string, string | null> | undefined {
  if (!unitId) return undefined
  return { business_unit_id: unitId === NO_UNIT_ID ? null : unitId }
}

/** Unidade sugerida para um formulário novo: a selecionada (nunca a pseudo-unidade "Sem unidade"). */
export function formUnitDefault(unitId: string | null): string {
  return unitId && unitId !== NO_UNIT_ID ? unitId : ''
}

function readMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(BUSINESS_UNIT_STORAGE_KEY)
    if (!raw) return {}
    const v = JSON.parse(raw) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function readStoredBusinessUnit(companyId: string | null): string | null {
  if (!companyId) return null
  return readMap()[companyId] ?? null
}

export function storeBusinessUnit(companyId: string | null, unitId: string | null) {
  if (!companyId) return
  try {
    const map = readMap()
    if (unitId) map[companyId] = unitId
    else delete map[companyId]
    localStorage.setItem(BUSINESS_UNIT_STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

/** Todas as unidades da empresa ativa (ativas e inativas), por nome. Vazio se a tabela não existir. */
export function useBusinessUnitsQuery() {
  const { activeCompanyId } = useAuth()
  return useQuery({
    // mesma chave de Cadastros (src/components/cadastros/queries.ts → cadastrosKeys.units)
    queryKey: ['cadastros', 'business_units', activeCompanyId],
    enabled: !!activeCompanyId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('business_units')
        .select('*')
        .eq('company_id', activeCompanyId!)
        .order('name')
      // antes da migration 0005 a tabela não existe: trata como "sem unidades"
      if (error) return [] as BusinessUnit[]
      return (data ?? []) as BusinessUnit[]
    },
  })
}

/** Há contas/lançamentos sem unidade? (mostra a pílula "Sem unidade") */
function useHasRecordsWithoutUnit(enabled: boolean) {
  const { activeCompanyId } = useAuth()
  return useQuery({
    queryKey: ['empresa', 'sem-unidade', activeCompanyId],
    enabled: enabled && !!activeCompanyId,
    staleTime: 60_000,
    queryFn: async () => {
      const results = await Promise.all(
        ['accounts_payable', 'accounts_receivable', 'cash_transactions'].map((t) =>
          supabase
            .from(t)
            .select('id')
            .eq('company_id', activeCompanyId!)
            .is('business_unit_id', null)
            .limit(1),
        ),
      )
      return results.some((r) => !r.error && (r.data?.length ?? 0) > 0)
    },
  })
}

export interface UseBusinessUnitResult {
  /** unidades ATIVAS (para seletores/pílulas) */
  units: BusinessUnit[]
  /** todas as unidades (inclui inativas — para exibir nomes em registros antigos) */
  allUnits: BusinessUnit[]
  /** id selecionado (null = Todas; NO_UNIT_ID = só registros sem unidade) */
  selectedId: string | null
  /** "Sem unidade" selecionado */
  isNoUnit: boolean
  /** há registros sem unidade (mostra a pílula "Sem unidade") */
  hasRecordsWithoutUnit: boolean
  selected: BusinessUnit | null
  setSelected: (id: string | null) => void
  hasUnits: boolean
  isLoading: boolean
  /** nome/cor por id */
  unitById: Map<string, BusinessUnit>
}

/** Somente o id selecionado (validado contra a lista de unidades quando carregada). */
export function useSelectedBusinessUnitId(): string | null {
  return useBusinessUnit().selectedId
}

export function useBusinessUnit(): UseBusinessUnitResult {
  const { activeCompanyId } = useAuth()
  const [params, setParams] = useSearchParams()
  const q = useBusinessUnitsQuery()
  const allUnits = useMemo(() => q.data ?? [], [q.data])
  const units = useMemo(() => allUnits.filter((u) => u.active), [allUnits])
  const unitById = useMemo(() => new Map(allUnits.map((u) => [u.id, u])), [allUnits])

  const fromUrl = params.get(BUSINESS_UNIT_PARAM)
  const raw = fromUrl || readStoredBusinessUnit(activeCompanyId)
  // depois de carregar a lista, descarta ids que não existem (ex.: unidade excluída, outra empresa)
  const selectedId =
    raw && (raw === NO_UNIT_ID ? allUnits.length > 0 || !q.isSuccess : q.isSuccess ? unitById.has(raw) : true)
      ? raw
      : null
  const noUnitQ = useHasRecordsWithoutUnit(allUnits.length > 0)

  // URL explícita vence: guarda como preferência da empresa
  useEffect(() => {
    if (fromUrl && q.isSuccess && (unitById.has(fromUrl) || fromUrl === NO_UNIT_ID))
      storeBusinessUnit(activeCompanyId, fromUrl)
  }, [fromUrl, q.isSuccess, unitById, activeCompanyId])

  const setSelected = useCallback(
    (id: string | null) => {
      storeBusinessUnit(activeCompanyId, id)
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (id) next.set(BUSINESS_UNIT_PARAM, id)
          else next.delete(BUSINESS_UNIT_PARAM)
          return next
        },
        { replace: true },
      )
    },
    [activeCompanyId, setParams],
  )

  return {
    units,
    allUnits,
    selectedId,
    isNoUnit: selectedId === NO_UNIT_ID,
    hasRecordsWithoutUnit: !!noUnitQ.data || selectedId === NO_UNIT_ID,
    selected: selectedId ? (unitById.get(selectedId) ?? null) : null,
    setSelected,
    hasUnits: units.length > 0,
    isLoading: q.isLoading,
    unitById,
  }
}
