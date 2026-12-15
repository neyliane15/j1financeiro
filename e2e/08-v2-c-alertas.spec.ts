import { test, expect, loginAs, dialog, toast, brl, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'
import { addDays, demoClient, n, sum, todayBR, unitPill, U_ENG } from './v2-helpers'
import type { Page } from '@playwright/test'

/** Alertas diários do Dashboard (CONTRATO_V2 §8) com os dados do seed. */
const today = todayBR()
interface Open { id: string; description: string; amount: number; due_date: string; business_unit_id: string | null; payment_method: string | null }

async function openAccounts(unit: string | null = null) {
  const c = await demoClient()
  const q = (t: string, f: string) => {
    let b = c.from(t).select('id,description,amount,due_date,business_unit_id,payment_method').is(f, null).lte('due_date', addDays(today, 7))
    if (unit) b = b.eq('business_unit_id', unit)
    return b
  }
  const [p, r] = await Promise.all([q('accounts_payable', 'paid_date'), q('accounts_receivable', 'received_date')])
  const norm = (rows: unknown) => (rows as Open[]).map((x) => ({ ...x, amount: n(x.amount) }))
  const P = norm(p.data)
  const R = norm(r.data)
  const g = (rows: Open[]) => ({
    hoje: rows.filter((x) => x.due_date === today),
    atrasadas: rows.filter((x) => x.due_date < today),
    proximos: rows.filter((x) => x.due_date > today),
  })
  return { pagar: g(P), receber: g(R) }
}

const strip = (page: Page) => page.getByRole('region', { name: 'Atenção hoje' })
const card = (page: Page, title: string) => strip(page).getByRole('button', { name: new RegExp(`^${title}`) })
const contas = (k: number) => `${k} ${k === 1 ? 'conta' : 'contas'}`

test.describe('Atenção hoje e sino', () => {
  test('faixa mostra vencem hoje / em atraso / 7 dias com os valores do seed; pagar pela ação rápida remove do alerta', async ({ page }) => {
    const e = await openAccounts()
    expect(e.pagar.hoje.length).toBeGreaterThan(0)
    expect(e.pagar.atrasadas.length).toBeGreaterThan(0)
    expect(e.pagar.proximos.length).toBeGreaterThan(0)
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    await expect(strip(page)).toBeVisible()
    await expect(strip(page)).toContainText(new Date(`${today}T12:00:00`).toLocaleDateString('pt-BR'))

    const groups: [string, 'hoje' | 'atrasadas' | 'proximos'][] = [
      ['Vencem hoje', 'hoje'],
      ['Em atraso', 'atrasadas'],
      ['Pendentes nos próximos 7 dias', 'proximos'],
    ]
    for (const [title, k] of groups) {
      const c = card(page, title)
      const total = e.pagar[k].length + e.receber[k].length
      await expect(c).toContainText(contas(total))
      await expect(c).toContainText(`A pagar ${brl(sum(e.pagar[k], (x) => x.amount))}`.replace(/ /g, ' '))
      if (e.receber[k].length) await expect(c).toContainText(`A receber ${brl(sum(e.receber[k], (x) => x.amount))}`)
      await c.click()
      const list = strip(page).locator('#attention-list')
      await expect(list.getByRole('listitem')).toHaveCount(total)
      for (const x of e.pagar[k]) await expect(list.getByRole('listitem', { name: `${x.description} ${brl(x.amount)}` })).toBeVisible()
      // links para a lista filtrada
      const status = k === 'hoje' ? 'hoje' : k === 'atrasadas' ? 'vencido' : 'proximos'
      await expect(list.getByRole('link', { name: 'Ver contas a pagar' })).toHaveAttribute('href', `/empresa/contas-pagar?status=${status}`)
      await c.click()
    }

    // sino: contador (hoje + atrasadas)
    const count = e.pagar.hoje.length + e.receber.hoje.length + e.pagar.atrasadas.length + e.receber.atrasadas.length
    const bell = page.getByRole('button', { name: /^Notificações/ })
    await expect(bell).toHaveAccessibleName(`Notificações: ${count} contas hoje ou em atraso`)
    await expect(page.getByTestId('alerts-count')).toHaveText(String(count))
    await bell.click()
    await expect(page.getByText(`${count} hoje / em atraso`)).toBeVisible()
    await expect(page.getByText('Vencem hoje', { exact: true }).last()).toBeVisible()
    await page.keyboard.press('Escape')

    // ação rápida "Pagar" na lista de hoje
    const alvo = e.pagar.hoje.reduce((a, b) => (a.amount < b.amount ? a : b))
    try {
      await card(page, 'Vencem hoje').click()
      await strip(page).getByRole('button', { name: `Pagar: ${alvo.description}` }).click()
      const d = dialog(page, 'Baixar pagamento')
      await expect(d).toBeVisible()
      await d.getByRole('button', { name: 'Confirmar' }).click()
      await expect(toast(page, 'Pagamento registrado.')).toBeVisible()
      await expect(d).toBeHidden()
      const totalHoje = e.pagar.hoje.length + e.receber.hoje.length - 1
      await expect(card(page, 'Vencem hoje')).toContainText(contas(totalHoje))
      await expect(card(page, 'Vencem hoje')).toContainText(`A pagar ${brl(sum(e.pagar.hoje, (x) => x.amount) - alvo.amount)}`)
      await expect(strip(page).getByRole('listitem', { name: `${alvo.description} ${brl(alvo.amount)}` })).toHaveCount(0)
      await expect(page.getByTestId('alerts-count')).toHaveText(String(count - 1))
      const c = await demoClient()
      const { data } = await c.from('accounts_payable').select('paid_date,paid_amount').eq('id', alvo.id).single()
      expect(data).toEqual({ paid_date: today, paid_amount: alvo.amount })
    } finally {
      const c = await demoClient()
      await c.from('accounts_payable').update({ paid_date: null, paid_amount: null, payment_method: alvo.payment_method }).eq('id', alvo.id)
    }
  })

  test('alertas respeitam a unidade selecionada e ?status=hoje|vencido|proximos filtra Contas a Pagar', async ({ page }) => {
    const e = await openAccounts(U_ENG)
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    await unitPill(page, 'J1 Engenharia').click()
    await expect(card(page, 'Vencem hoje')).toContainText(contas(e.pagar.hoje.length + e.receber.hoje.length))
    await expect(card(page, 'Em atraso')).toContainText(contas(e.pagar.atrasadas.length + e.receber.atrasadas.length))
    await unitPill(page, 'Todas').click()

    const all = await openAccounts()
    const table = page.getByRole('table', { name: 'Contas a Pagar' })
    for (const [status, rows, label] of [
      ['hoje', all.pagar.hoje, 'Vence hoje'],
      ['vencido', all.pagar.atrasadas, 'Vencido'],
      ['proximos', all.pagar.proximos, 'Próximos 7 dias'],
    ] as const) {
      await page.goto(`/empresa/contas-pagar?status=${status}`)
      await expect(page.getByLabel('Filtrar por status')).toHaveValue(status)
      await expect(page.getByLabel('Filtrar por status').locator('option:checked')).toHaveText(label)
      await expect(table.locator('tbody tr')).toHaveCount(rows.length)
      for (const x of rows) await expect(table.getByText(x.description, { exact: true })).toBeVisible()
    }
    // linha que vence hoje fica destacada; atrasada mostra "há N dias"
    await page.goto('/empresa/contas-pagar?status=aberto')
    await expect(table.locator('tr[data-vence-hoje]')).toHaveCount(all.pagar.hoje.length)
    const atrasada = all.pagar.atrasadas.reduce((a, b) => (a.due_date > b.due_date ? a : b))
    const dias = Math.round((Date.parse(today) - Date.parse(atrasada.due_date)) / 86_400_000)
    await expect(table.locator('tr', { hasText: atrasada.description })).toContainText(new RegExp(`há ${dias} dias?`))
  })
})

test.describe('Resumo do dia', () => {
  test.use({ autoDismissDailySummary: false })

  test('abre 1x por dia, não reabre após fechar/recarregar e reabre no dia seguinte', async ({ page }) => {
    const e = await openAccounts()
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    const d = dialog(page, 'Resumo do dia')
    await expect(d).toBeVisible()
    await expect(d).toContainText(new Date(`${today}T12:00:00`).toLocaleDateString('pt-BR'))
    const hoje = e.pagar.hoje.length + e.receber.hoje.length
    const atr = e.pagar.atrasadas.length + e.receber.atrasadas.length
    await expect(d).toContainText(new RegExp(`Vencem hoje\\s*${hoje}Em atraso\\s*${atr}`))
    await expect(d).toContainText(`A pagar${brl(sum([...e.pagar.hoje, ...e.pagar.atrasadas], (x) => x.amount))}`)
    await expect(d).toContainText(`A receber${brl(sum([...e.receber.hoje, ...e.receber.atrasadas], (x) => x.amount))}`)
    await expect(d.getByRole('listitem')).toHaveCount(hoje + atr)
    await d.getByRole('button', { name: 'Entendi' }).click()
    await expect(d).toBeHidden()

    const key = await page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith('prumo.dailySummary.')))
    expect(key).toMatch(/^prumo\.dailySummary\.[0-9a-f-]+\.00000000-0000-4000-8000-00000000d3e0$/)
    expect(await page.evaluate((k) => localStorage.getItem(k), key!)).toBe(today)

    // recarregar / navegar não reabre
    await page.reload()
    await expect(page.getByRole('region', { name: 'Atenção hoje' })).toBeVisible()
    await page.waitForTimeout(800)
    await expect(d).toBeHidden()
    await page.goto('/empresa/contas-pagar')
    await page.goto('/empresa')
    await expect(page.getByRole('region', { name: 'Atenção hoje' })).toBeVisible()
    await page.waitForTimeout(800)
    await expect(d).toBeHidden()

    // "dia seguinte": a marca é de ontem → abre de novo
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key!, addDays(today, -1)])
    await page.reload()
    await expect(d).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(d).toBeHidden()
  })
})
