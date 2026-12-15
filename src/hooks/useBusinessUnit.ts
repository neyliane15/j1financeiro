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

export interface UseBusinessUnitResult {
  /** unidades ATIVAS (para seletores/pílulas) */
  units: BusinessUnit[]
  /** todas as unidades (inclui inativas — para exibir nomes em registros antigos) */
  allUnits: BusinessUnit[]
  /** id selecionado (null = Todas) */
  selectedId: string | null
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
  const selectedId = raw && (q.isSuccess ? unitById.has(raw) : true) ? raw : null

  // URL explícita vence: guarda como preferência da empresa
  useEffect(() => {
    if (fromUrl && q.isSuccess && unitById.has(fromUrl)) storeBusinessUnit(activeCompanyId, fromUrl)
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
    selected: selectedId ? (unitById.get(selectedId) ?? null) : null,
    setSelected,
    hasUnits: units.length > 0,
    isLoading: q.isLoading,
    unitById,
  }
}
