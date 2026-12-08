import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import type { Company, Profile } from '@/lib/types'

export interface AuthContextValue {
  session: Session | null
  profile: Profile | null
  company: Company | null
  /** true enquanto a sessão/perfil iniciais estão carregando */
  loading: boolean
  isAdmin: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null; profile: Profile | null }>
  signOut: () => Promise<void>
  /** Recarrega profile/company do usuário atual */
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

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
        await supabase.auth.signOut()
        return { error: 'Usuário inativo. Fale com o administrador.', profile: null }
      }
      return { error: null, profile: p }
    },
    [applySession],
  )

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    setSession(null)
    setProfile(null)
    setCompany(null)
  }, [])

  const refresh = useCallback(async () => {
    await applySession(session)
  }, [applySession, session])

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      profile,
      company,
      loading,
      isAdmin: profile?.role === 'admin',
      signIn,
      signOut,
      refresh,
    }),
    [session, profile, company, loading, signIn, signOut, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>')
  return ctx
}
