import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** true quando VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY estão definidas. */
export const isSupabaseConfigured = Boolean(url && anonKey)

/**
 * Cliente Supabase (sem tipagem genérica — use os tipos de `@/lib/types`
 * com `.returns<T[]>()` ou casts nas consultas).
 * Se as variáveis não estiverem configuradas, usamos valores fictícios para não
 * quebrar a aplicação; a tela de login exibe um aviso (veja `isSupabaseConfigured`).
 */
export const supabase = createClient(
  url || 'http://localhost:54321',
  anonKey || 'public-anon-key-nao-configurada',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  },
)

/** Extrai mensagem legível de erros do Supabase / Edge Functions. */
export function getErrorMessage(err: unknown): string {
  if (!err) return 'Erro desconhecido'
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message
  if (typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message
  }
  return 'Erro desconhecido'
}
