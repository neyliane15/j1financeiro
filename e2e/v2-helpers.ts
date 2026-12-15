import { expect, type Page } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { brl, signedClient, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'

/** Ids fixos do seed V2 (supabase/seed.sql). */
export const DEMO_COMPANY = '00000000-0000-4000-8000-00000000d3e0'
export const U_ENG = '00000000-0000-4000-8000-0000000b0e01' // J1 Engenharia
export const U_ARQ = '00000000-0000-4000-8000-0000000b0e02' // J1 Arquitetura
export const BK_ITAU = '00000000-0000-4000-8000-0000000ba001'
export const BK_INTER = '00000000-0000-4000-8000-0000000ba002'
export const CL_JARDINS = '00000000-0000-4000-8000-0000000c1e01'
export const CL_AURORA = '00000000-0000-4000-8000-0000000c1e02'
export const CL_LAGO = '00000000-0000-4000-8000-0000000c1e03'
export const CL_BRJ = '00000000-0000-4000-8000-0000000c1e04' // BRJ PARTICIPAÇÕES / CAMBOINHAS

/** Data de hoje (yyyy-mm-dd) em America/Sao_Paulo — igual a public.today_br() e ao navegador dos testes. */
export function todayBR(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** dd/MM/aaaa */
export function br(iso: string) {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

/** 1º e último dia do mês de `iso` deslocado `months` meses. */
export function monthBounds(iso: string, months = 0): { start: string; end: string } {
  const [y, m] = iso.split('-').map(Number)
  const s = new Date(Date.UTC(y, m - 1 + months, 1))
  const e = new Date(Date.UTC(y, m + months, 0))
  return { start: s.toISOString().slice(0, 10), end: e.toISOString().slice(0, 10) }
}

export const round2 = (v: number) => Math.round(v * 100) / 100
export const sum = <T>(rows: T[], f: (r: T) => number) => round2(rows.reduce((a, r) => a + f(r), 0))
export const n = (v: unknown) => Number(v ?? 0)

let demoCache: SupabaseClient | null = null
/** supabase-js autenticado como o usuário demo (empresa do seed). */
export async function demoClient() {
  if (!demoCache) demoCache = (await signedClient(DEMO_EMAIL, DEMO_PASSWORD)).client
  return demoCache
}

/** Texto do <main> normalizado (espaços colapsados, NBSP → espaço). */
export async function mainText(page: Page) {
  const t = await page.locator('main').innerText()
  return t.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Espera o <main> conter "<label> <valor>" (ex.: KPI "Vencidos a pagar R$ 38.892,90"). */
export async function expectLabelValue(page: Page, label: string, value: number | string) {
  const v = typeof value === 'number' ? brl(value) : value
  await expect.poll(() => mainText(page), { message: `${label} = ${v}` }).toContain(`${label} ${v}`)
}

/** Pílula da unidade de negócio (radiogroup "Unidade de negócio"). */
export function unitPill(page: Page, name: string) {
  return page.getByRole('radiogroup', { name: 'Unidade de negócio' }).getByRole('radio', { name, exact: true })
}

/** Aguarda carregamentos (skeletons) terminarem. */
export async function settled(page: Page) {
  await page.waitForLoadState('networkidle')
  await expect(page.locator('main .animate-pulse')).toHaveCount(0)
}
