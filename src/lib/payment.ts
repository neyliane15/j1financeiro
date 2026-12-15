/** Forma de pagamento que debita direto de uma conta bancária cadastrada. */
export const DEBITO_EM_CONTA = 'Débito em conta'

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()

/** Formas que saem direto do banco (exigem a conta bancária). */
export function isBankDebit(method: string | null | undefined): boolean {
  if (!method) return false
  const m = norm(method)
  return m === 'debito em conta' || m === 'debito automatico'
}

/** Rótulo da conta: "Conta PJ · Itaú" (sem repetir quando nome e banco coincidem). */
export function bankLabel(account: { name: string; bank_name?: string | null } | null | undefined): string {
  if (!account) return ''
  const bank = account.bank_name?.trim()
  return bank && norm(bank) !== norm(account.name) ? `${account.name} · ${bank}` : account.name
}
