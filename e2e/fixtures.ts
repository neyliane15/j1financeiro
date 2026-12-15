import { test as base, expect, type BrowserContext, type Page } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ANON_KEY,
  SUPABASE_URL,
} from './stack/config.mjs'

export { expect }
export * from './stack/config.mjs'

/**
 * Marca o "Resumo do dia" de hoje como já visto (qualquer usuário/empresa) antes de navegar:
 * o app lê `localStorage['prumo.dailySummary.<userId>.<companyId>']` e só abre o modal se o valor
 * não for a data de hoje. Aplicado automaticamente pelo fixture `test`; contextos criados à mão
 * (`browser.newContext()`) devem chamar este helper.
 */
export async function markDailySummarySeen(target: Page | BrowserContext) {
  await target.addInitScript(() => {
    const orig = Storage.prototype.getItem
    Storage.prototype.getItem = function (key: string) {
      if (typeof key === 'string' && key.startsWith('prumo.dailySummary.')) {
        const d = new Date()
        const p = (n: number) => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
      }
      return orig.call(this, key)
    }
  })
}

/**
 * `test` com verificação automática de erros no console do navegador:
 * qualquer console.error / pageerror não previsto falha o teste.
 * Use `consoleGuard.allow(/regex/)` para erros esperados (ex.: 400 do login inválido).
 */
export const test = base.extend<{
  consoleGuard: { allow: (re: RegExp) => void }
  /**
   * Marca no localStorage que o "Resumo do dia" de hoje já foi visto (o modal abre 1x/dia por
   * usuário+empresa no Dashboard e bloquearia cliques). Para testar o modal:
   * `test.use({ autoDismissDailySummary: false })`.
   */
  autoDismissDailySummary: boolean
}>({
  autoDismissDailySummary: [true, { option: true }],
  consoleGuard: [
    async ({ page, autoDismissDailySummary }, use) => {
      const errors: string[] = []
      const allowed: RegExp[] = []
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`${m.text()} @ ${m.location().url}`)
      })
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
      if (autoDismissDailySummary) {
        await markDailySummarySeen(page)
      }
      await use({ allow: (re) => allowed.push(re) })
      const unexpected = errors.filter((e) => !allowed.some((r) => r.test(e)))
      expect(unexpected, 'Erros inesperados no console do navegador').toEqual([])
    },
    { auto: true },
  ],
})

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------
export async function login(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha', { exact: false }).first().fill(password)
  await page.getByRole('button', { name: 'Entrar' }).click()
}

export async function loginAs(page: Page, email: string, password: string, expectedPath: RegExp) {
  await login(page, email, password)
  await expect(page).toHaveURL(expectedPath)
}

export async function logout(page: Page) {
  await page.getByRole('button', { name: /Menu do usuário/ }).click()
  await page.getByRole('menuitem', { name: 'Sair' }).click()
  await expect(page).toHaveURL(/\/login/)
}

export function dialog(page: Page, name?: string | RegExp) {
  return name ? page.getByRole('dialog', { name }) : page.getByRole('dialog')
}

/** Toast de sucesso/erro (role=status). */
export function toast(page: Page, text: string | RegExp) {
  return page.getByRole('status').filter({ hasText: text })
}

/** Garante que não há rolagem horizontal na página. */
export async function expectNoHorizontalOverflow(page: Page) {
  const r = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    width: window.innerWidth,
  }))
  expect(Math.max(r.scroll, r.body), `overflow horizontal em ${page.url()}`).toBeLessThanOrEqual(r.width + 1)
}

/** Texto normalizado das células de uma linha (espaços colapsados, NBSP -> espaço). */
export async function rowCells(row: ReturnType<Page['locator']>) {
  // allInnerTexts() não espera: aguarda a linha aparecer (dados ainda carregando => [] e falha intermitente)
  await row.first().waitFor({ state: 'visible' })
  const cells = await row.locator('td,th').allInnerTexts()
  return cells.map((c) => c.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim())
}

/** "R$ 1.234,56" no formato do Intl pt-BR (com espaço normal). */
export function brl(v: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/\u00a0/g, ' ')
}

// ---------------------------------------------------------------------------
// API helpers (supabase-js contra o gateway local)
// ---------------------------------------------------------------------------
export function newClient(): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
}

export async function signedClient(email: string, password: string) {
  const c = newClient()
  const { data, error } = await c.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`login ${email}: ${error.message}`)
  return { client: c, session: data.session!, userId: data.user!.id }
}

/**
 * Sessão nova a cada chamada (independente das sessões abertas pela UI nos testes).
 * O "Sair" da UI usa signOut({ scope: 'local' }) e só revoga a sessão daquele navegador.
 */
export async function adminClient() {
  return (await signedClient(ADMIN_EMAIL, ADMIN_PASSWORD)).client
}

export function uniq(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
}

export interface TestCompany {
  companyId: string
  userId: string
  email: string
  password: string
  name: string
}

/** Cria empresa + usuário (company_admin) pela Edge Function real. */
export async function createCompany(name = uniq('Empresa Teste'), role = 'company_admin'): Promise<TestCompany> {
  const admin = await adminClient()
  const email = `${uniq('user').toLowerCase()}@prumo.test`
  const password = 'Senha@12345'
  const { data, error } = await admin.functions.invoke('admin-users', {
    body: {
      action: 'create_company_user',
      company: { name },
      user: { email, password, full_name: `Usuário ${name}`, role },
    },
  })
  if (error) throw new Error(`create_company_user: ${error.message}`)
  return { companyId: data.company_id, userId: data.user_id, email, password, name }
}

export async function categoryId(client: SupabaseClient, name: string) {
  const { data, error } = await client.from('categories').select('id').eq('name', name).single()
  if (error) throw error
  return data.id as string
}
