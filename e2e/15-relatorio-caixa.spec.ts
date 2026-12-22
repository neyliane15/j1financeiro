import { readFileSync } from 'node:fs'
import { test, expect, loginAs, toast, createCompany, signedClient, type TestCompany } from './fixtures'

/** Caixa da Obra: botão "Relatório" gera o RESUMO DE CAIXA DE OBRA em PDF para o cliente. */
let co: TestCompany
let clientId = ''

test.beforeAll(async () => {
  co = await createCompany(`Relatorio ${Date.now()}`)
  const api = (await signedClient(co.email, co.password)).client
  const c = await api
    .from('clients')
    .insert({ name: 'Marina Costa', obra_name: 'Cond. Mar Azul 12/301', cash_number: '014', start_date: '2026-10-12' })
    .select('id')
    .single()
  expect(c.error).toBeNull()
  clientId = c.data!.id
  const ins = await api.from('client_cash_entries').insert([
    { client_id: clientId, entry_date: '2026-10-08', type: 'saida', amount: 60, supplier: 'Chaveiro Centro', category: 'IMPLANTAÇÃO', subcategory: 'COPIAS', description: 'Chaves', payment_method: 'PIX' },
    { client_id: clientId, entry_date: '2026-10-16', type: 'entrada', amount: 5000, supplier: 'J1 Engenharia', category: 'CRÉDITO', subcategory: 'CAIXA', description: 'Caixa de obra', payment_method: 'PIX' },
    { client_id: clientId, entry_date: '2026-10-28', type: 'saida', amount: 1141.98, supplier: 'Depósito Sul', category: 'MATERIAL', subcategory: 'BRUTO', description: 'Argamassa', payment_method: 'PIX' },
  ])
  expect(ins.error).toBeNull()
})

test('Relatório: PDF no layout RESUMO DE CAIXA DE OBRA com totais', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/caixa`)
  await expect(page.getByRole('row', { name: /Argamassa/ })).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Relatório' }).click()])
  expect(download.suggestedFilename()).toMatch(/^resumo-caixa-de-obra-cond-mar-azul-12-301-\d{4}-\d{2}-\d{2}\.pdf$/)
  await expect(toast(page, 'Relatório gerado.')).toBeVisible()
  const txt = readFileSync((await download.path())!, 'latin1')
  expect(txt.startsWith('%PDF')).toBe(true)
  for (const s of [
    'RESUMO DE CAIXA DE OBRA',
    'CAIXA N',
    '014',
    'CLIENTE: MARINA COSTA',
    'OBRA: COND. MAR AZUL 12/301',
    'INICIO: 12/10/26',
    '8-out-26',
    'CHAVEIRO CENTRO',
    'J1 ENGENHARIA',
    '5.000,00',
    '1.141,98',
    '1.201,98', // total débito
    '3.798,02', // saldo final
    '/Subtype /Image', // logo
  ])
    expect(txt, s).toContain(s)
  if (process.env.SAVE_REPORT) await download.saveAs(process.env.SAVE_REPORT)
})
