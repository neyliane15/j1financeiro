import { useQuery } from '@tanstack/react-query'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { supabase } from '@/lib/supabase'
import type { AdminUserListItem, AdminUsersRequest, Company } from '@/lib/types'

export const adminKeys = {
  companies: ['admin', 'companies'] as const,
  users: ['admin', 'users'] as const,
}

function translate(msg: string): string {
  if (/failed to send a request|failed to fetch|network/i.test(msg)) return 'Não foi possível contactar o servidor.'
  if (/non-2xx/i.test(msg)) return 'O servidor recusou a operação.'
  return msg
}

/**
 * Chama a Edge Function `admin-users`. Em caso de erro HTTP, lê a mensagem
 * `{ error }` do corpo da resposta (error.context) e lança um Error legível.
 */
export async function adminUsers<T = unknown>(body: AdminUsersRequest): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) {
    let message = error.message
    const ctx = (error as { context?: unknown }).context
    if (ctx && typeof (ctx as Response).json === 'function') {
      try {
        const payload = (await (ctx as Response).json()) as { error?: string; message?: string }
        message = payload?.error ?? payload?.message ?? message
      } catch {
        /* corpo não-JSON: mantém a mensagem original */
      }
    }
    throw new Error(translate(message))
  }
  if (data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string') {
    throw new Error((data as { error: string }).error)
  }
  return data as T
}

export function useAdminCompanies() {
  return useQuery({
    queryKey: adminKeys.companies,
    queryFn: async () => unwrap<Company[]>(await supabase.from('companies').select('*').order('name')),
  })
}

export function useAdminUsers() {
  return useQuery({
    queryKey: adminKeys.users,
    queryFn: async () => {
      const res = await adminUsers<{ users: AdminUserListItem[] }>({ action: 'list_users' })
      return res?.users ?? []
    },
  })
}

const PW_SETS = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%&*?']

/** Gera senha forte (padrão 12 caracteres) com maiúsculas, minúsculas, números e símbolos. */
export function generatePassword(length = 12): string {
  const all = PW_SETS.join('')
  const rand = (n: number) => {
    const a = new Uint32Array(1)
    crypto.getRandomValues(a)
    return a[0] % n
  }
  const chars = PW_SETS.map((s) => s[rand(s.length)])
  while (chars.length < length) chars.push(all[rand(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}
