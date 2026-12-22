import { readFileSync } from 'node:fs'
import { test, expect, loginAs, dialog, toast, createCompany, signedClient, categoryId, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/** Contas a Pagar: botão "Baixar PDF" por semana (segunda a domingo) ou por intervalo de datas. */
let co: TestCompany
let api: SupabaseClient

test.beforeAll(async () => {
  co = await createCompany(`PDF Pagar ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const mat = await categoryId(api, 'Materiais')
  const ins = await api.from('accounts_payable').insert([
    { description: 'Cimento semana', supplier: 'Loja Alfa', category_id: mat, subcategory: 'CIMENTO', amount: 300, competence_date: '2025-03-10', due_date: '2025-03-10', payment_method: 'PIX' },
    { description: 'Areia semana', supplier: 'Loja Beta', category_id: mat, amount: 150.5, competence_date: '2025-03-14', due_date: '2025-03-14', paid_date: '2025-03-14' },
    { description: 'Ferro fora', supplier: 'Loja Gama', category_id: mat, amount: 999, competence_date: '2025-03-20', due_date: '2025-03-20' },
  ])
  expect(ins.error).toBeNull()
})

/** Texto do PDF (jsPDF grava o texto sem compressão). */
function pdfText(path: string) {
  return readFileSync(path, 'latin1')
}

test('PDF por semana: só as contas de segunda a domingo, com subtotal por dia', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-pagar?inicio=2025-03&fim=2025-03')
  await page.getByRole('button', { name: 'Baixar PDF' }).click()
  const d = dialog(page, 'Baixar PDF das contas a pagar')
  await expect(d.getByRole('radio', { name: 'Por semana' })).toHaveAttribute('aria-checked', 'true')
  await d.getByLabel('Qualquer dia da semana').fill('2025-03-12') // quarta
  await expect(d.getByTestId('semana-escolhida')).toContainText('Semana de 10/03/2025 (segunda) a 16/03/2025 (domingo)')
  await d.getByRole('button', { name: 'Próxima semana' }).click()
  await expect(d.getByTestId('semana-escolhida')).toContainText('17/03/2025')
  await d.getByRole('button', { name: 'Semana anterior' }).click()
  await expect(d.getByTestId('semana-escolhida')).toContainText('10/03/2025')

  const [download] = await Promise.all([page.waitForEvent('download'), d.getByRole('button', { name: 'Baixar PDF' }).click()])
  expect(download.suggestedFilename()).toBe('contas-a-pagar-semana-2025-03-10-a-2025-03-16.pdf')
  await expect(toast(page, 'PDF gerado com 2 conta(s).')).toBeVisible()
  const txt = pdfText((await download.path())!)
  expect(txt.startsWith('%PDF')).toBe(true)
  for (const s of ['Contas a Pagar', 'Semana de 10/03/2025 a 16/03/2025', 'Cimento semana', 'Loja Alfa', 'Areia semana', '2 contas', '450,50', '10/03/2025 ', '14/03/2025 '])
    expect(txt, s).toContain(s)
  expect(txt).not.toContain('Ferro fora')
})

test('PDF por data: intervalo livre e só em aberto', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-pagar?inicio=2025-03&fim=2025-03')
  await page.getByRole('button', { name: 'Baixar PDF' }).click()
  const d = dialog(page, 'Baixar PDF das contas a pagar')
  await d.getByRole('radio', { name: 'Por data' }).click()
  await d.getByLabel('De').fill('2025-03-20')
  await d.getByLabel('Até').fill('2025-03-01')
  await d.getByRole('button', { name: 'Baixar PDF' }).click()
  await expect(d.getByRole('alert')).toHaveText('A data inicial deve ser antes da final.')
  await d.getByLabel('De').fill('2025-03-01')
  await d.getByLabel('Até').fill('2025-03-31')
  await d.getByLabel('Situação').selectOption('aberto')
  const [download] = await Promise.all([page.waitForEvent('download'), d.getByRole('button', { name: 'Baixar PDF' }).click()])
  expect(download.suggestedFilename()).toBe('contas-a-pagar-2025-03-01-a-2025-03-31.pdf')
  const txt = pdfText((await download.path())!)
  for (const s of ['Vencimento de 01/03/2025 a 31/03/2025', 'Cimento semana', 'Ferro fora', '2 contas']) expect(txt, s).toContain(s)
  expect(txt).not.toContain('Areia semana')
  await page.screenshot({ path: 'docs/screenshots/28-pdf-contas-pagar.png' })
})
