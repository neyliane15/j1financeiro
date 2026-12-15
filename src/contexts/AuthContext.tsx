import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import type { Company, Profile } from '@/lib/types'

export interface AuthContextValue {
  session: Session | null
  profile: Profile | null
  /**
   * Empresa ATIVA: para usuários de empresa é a empresa do perfil; para o admin
   * é a empresa escolhida no seletor do topo (null se não houver nenhuma cadastrada).
   */
  company: Company | null
  /** id da empresa ativa — use em TODA leitura (filtro company_id), RPC (p_company_id) e insert */
  activeCompanyId: string | null
  /** Todas as empresas cadastradas (somente admin; [] para os demais), ordenadas por nome */
  companies: Company[]
  /** Admin: troca a empresa visualizada (persistida em localStorage) e limpa o cache de dados */
  setActiveCompany: (id: string) => void
  /** true enquanto a sessão/perfil iniciais estão carregando */
  loading: boolean
  isAdmin: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null; profile: Profile | null }>
  signOut: () => Promise<void>
  /** Recarrega profile/company do usuário atual */
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

/** Mesma chave de `adminKeys.companies` (components/admin/api.ts): invalidações da tela Admin atualizam o seletor. */
const ADMIN_COMPANIES_KEY = ['admin', 'companies'] as const
export const ADMIN_COMPANY_STORAGE_KEY = 'prumo.adminCompanyId'

function readStoredCompanyId(): string | null {
  try {
    return localStorage.getItem(ADMIN_COMPANY_STORAGE_KEY)
  } catch {
    return null
  }
}

function storeCompanyId(id: string | null) {
  try {
    if (id) localStorage.setItem(ADMIN_COMPANY_STORAGE_KEY, id)
    else localStorage.removeItem(ADMIN_COMPANY_STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

/** Empresa padrão do admin: a guardada (se ainda existir) ou a primeira ativa por nome (ou a primeira). */
export function pickAdminCompany(companies: Company[], stored: string | null): Company | null {
  if (stored) {
    const found = companies.find((c) => c.id === stored)
    if (found) return found
  }
  const sorted = [...companies].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  return sorted.find((c) => c.active) ?? sorted[0] ?? null
}

/** Queries que NÃO dependem da empresa ativa (tela Admin) e sobrevivem à troca de empresa. */
function isCompanyIndependent(key: readonly unknown[]): boolean {
  return key[0] === 'admin' || key[0] === 'companies'
}

async function loadProfile(userId: string): Promise<{ profile: Profile | null; company: Company | null }> {
  const { data: profile, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
  if (error || !profile) return { profile: null, company: null }
  const p = profile as Profile
  if (!p.company_id) return { profile: p, company: null }
  const { data: company } = await supabase.from('companies').select('*').eq('id', p.company_id).maybeSingle()
  return { profile: p, company: (company as Company | null) ?? null }
}

function translateAuthError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('invalid login credentials')) return 'E-mail ou senha inválidos.'
  if (m.includes('email not confirmed')) return 'E-mail ainda não confirmado.'
  // usuário desativado pelo admin (a Edge Function aplica ban no Auth)
  if (m.includes('banned')) return 'Usuário inativo. Fale com o administrador.'
  if (m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas. Aguarde alguns instantes e tente novamente.'
  if (m.includes('failed to fetch') || m.includes('network')) return 'Não foi possível conectar ao servidor.'
  return message
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [company, setCompany] = useState<Company | null>(null)
  const [loading, setLoading] = useState(true)
  const [storedCompanyId, setStoredCompanyId] = useState<string | null>(() => readStoredCompanyId())
  const qc = useQueryClient()
  const isAdmin = profile?.role === 'admin' && profile.active

  const applySession = useCallback(async (s: Session | null) => {
    setSession(s)
    if (s?.user) {
      const r = await loadProfile(s.user.id)
      setProfile(r.profile)
      setCompany(r.company)
      return r.profile
    }
    setProfile(null)
    setCompany(null)
    return null
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false)
      return
    }
    let active = true
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!active) return
        await applySession(data.session)
      })
      .finally(() => active && setLoading(false))

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_OUT') {
        setSession(null)
        setProfile(null)
        setCompany(null)
      } else if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setSession(s)
      } else if (event === 'SIGNED_IN') {
        // evita deadlock do supabase-js: chamada assíncrona fora do callback
        setTimeout(() => {
          if (active) void applySession(s)
        }, 0)
      }
    })
    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [applySession])

  const signIn = useCallback<AuthContextValue['signIn']>(
    async (email, password) => {
      if (!isSupabaseConfigured) return { error: 'Supabase não configurado (.env).', profile: null }
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) return { error: translateAuthError(error.message), profile: null }
      const p = await applySession(data.session)
      if (p && !p.active) {
        await supabase.auth.signOut({ scope: 'local' })
        return { error: 'Usuário inativo. Fale com o administrador.', profile: null }
      }
      return { error: null, profile: p }
    },
    [applySession],
  )

  // "Sair" encerra só a sessão DESTE navegador (scope 'local'); o padrão do supabase-js ('global')
  // derrubaria também o celular/outros computadores do usuário.
  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: 'local' })
    setSession(null)
    setProfile(null)
    setCompany(null)
  }, [])

  const refresh = useCallback(async () => {
    await applySession(session)
  }, [applySession, session])

  // Admin: lista de todas as empresas (RLS libera tudo para is_admin())
  const companiesQuery = useQuery({
    queryKey: ADMIN_COMPANIES_KEY,
    enabled: isAdmin && !!session,
    queryFn: async () => {
      const { data, error } = await supabase.from('companies').select('*').order('name')
      if (error) throw new Error(error.message)
      return (data ?? []) as Company[]
    },
  })
  const companies = useMemo(() => (isAdmin ? (companiesQuery.data ?? []) : []), [isAdmin, companiesQuery.data])
  const adminCompany = useMemo(
    () => (isAdmin ? pickAdminCompany(companies, storedCompanyId) : null),
    [isAdmin, companies, storedCompanyId],
  )
  const activeCompany = isAdmin ? adminCompany : company
  const activeCompanyId = activeCompany?.id ?? null

  const setActiveCompany = useCallback(
    (id: string) => {
      storeCompanyId(id)
      // as chaves de query já incluem o activeCompanyId; além disso descartamos o cache
      // da empresa anterior para nunca exibir dados de outra empresa
      if (id !== activeCompanyId) qc.removeQueries({ predicate: (q) => !isCompanyIndependent(q.queryKey) })
      setStoredCompanyId(id)
    },
    [qc, activeCompanyId],
  )

  const companiesLoading = isAdmin && !!session && companiesQuery.isPending

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      profile,
      company: activeCompany,
      activeCompanyId,
      companies,
      setActiveCompany,
      loading: loading || companiesLoading,
      isAdmin,
      signIn,
      signOut,
      refresh,
    }),
    [
      session,
      profile,
      activeCompany,
      activeCompanyId,
      companies,
      setActiveCompany,
      loading,
      companiesLoading,
      isAdmin,
      signIn,
      signOut,
      refresh,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>')
  return ctx
}
