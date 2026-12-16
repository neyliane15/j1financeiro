import { test, expect, loginAs, dialog, toast, rowCells, createCompany, signedClient, categoryId, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Plano de contas (categorias → subcategorias) em Contas a Pagar, Fluxo de Caixa, DRE e
 * Configurações; e banco obrigatório em qualquer forma de pagamento (menos Dinheiro).
 */
let co: TestCompany
let api: SupabaseClient

test.beforeAll(async () => {
  co = await createCompany(`Plano ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const b = await api.from('bank_accounts').insert({ name: 'C6 Empresa', bank_name: '336 – C6 Bank' }).select('id').single()
  expect(b.error).toBeNull()
  const [internet, salario] = await Promise.all(['Internet', 'Salário'].map((n) => categoryId(api, n)))
  const p = await api.from('accounts_payable').insert([
    { description: 'Fibra maio', category_id: internet, amount: 200, competence_date: '2025-05-05', due_date: '2025-05-10', paid_date: '2025-05-10' },
    { description: 'Folha maio', category_id: salario, amount: 800, competence_date: '2025-05-05', due_date: '2025-05-05', paid_date: '2025-05-05' },
  ])
  expect(p.error).toBeNull()
})

test('Contas a Pagar: categoria + subcategoria e banco obrigatório no Pix', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-pagar')
  await page.getByRole('button', { name: 'Nova conta a pagar' }).first().click()
  const d = dialog(page, 'Nova conta a pagar')
  await d.getByLabel('Descrição').fill('Conserto do ar')
  await d.getByLabel('Valor').fill('350,00')
  await d.getByLabel('Vencimento').fill('2026-12-20')
  const cat = d.getByLabel('Categoria', { exact: true })
  await expect(cat.locator('option')).toContainText(['Operacionais', 'Administrativas', 'Marketing', 'Financeiros', 'Pessoal', 'Cto', 'Utilities', 'Terceiros'])
  await cat.selectOption({ label: 'Operacionais' })
  const sub = d.getByLabel('Subcategoria')
  await expect(sub.locator('option')).toContainText([
    'Manutenção', 'Limpeza e Descartáveis', 'Papelaria', 'Insumos de Cozinha', 'Aluguel de Impressora', 'Rastreamento Veículo',
  ])
  await sub.selectOption({ label: 'Manutenção' })
  // as subcategorias das outras categorias também aparecem
  await expect(sub.locator('optgroup')).toHaveCount(8)
  await d.getByLabel('Forma de pagamento').selectOption('Pix')
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(d.getByText('Selecione o banco do pagamento.')).toBeVisible()
  await d.getByLabel(/^Banco do pagamento/).selectOption({ label: 'C6 Empresa · 336 – C6 Bank' })
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, 'Lançamento criado.')).toBeVisible()

  const row = page.getByRole('table', { name: 'Contas a Pagar' }).locator('tbody tr', { hasText: 'Conserto do ar' })
  await expect(row).toContainText('Operacionais')
  await expect(row).toContainText('Manutenção')
  await expect(row.getByTestId('pgto-info')).toHaveText('Pix · C6 Empresa · 336 – C6 Bank')
  const { data } = await api.from('accounts_payable').select('subcategory,category_id,bank_account_id').eq('description', 'Conserto do ar').single()
  expect(data!.subcategory).toBe('Manutenção')
  expect(data!.category_id).toBe(await categoryId(api, 'Manutenção'))
  expect(data!.bank_account_id).not.toBeNull()
})

test('Fluxo de Caixa por categoria e DRE com subcategorias', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/fluxo-caixa?inicio=2025-05&fim=2025-05')
  const t = page.getByRole('table', { name: 'Fluxo de caixa por categoria' })
  await expect(t).toContainText('Pessoal')
  expect(await rowCells(t.getByRole('row', { name: /^Pessoal/ }))).toEqual(['Pessoal', 'R$ 800,00', '80,0%'])
  expect(await rowCells(t.getByRole('row', { name: /^Utilities/ }))).toEqual(['Utilities', 'R$ 200,00', '20,0%'])
  await t.getByRole('button', { name: 'Utilities' }).click()
  expect(await rowCells(t.getByRole('row', { name: /^Internet/ }))).toEqual(['Internet', 'R$ 200,00', '20,0%'])

  await page.goto('/empresa/dre?inicio=2025-05&fim=2025-05')
  const dre = page.getByRole('table', { name: 'DRE por mês' })
  await expect(dre).toContainText('R$ 1.000,00')
  await dre.getByRole('button', { name: '(−) Despesas operacionais' }).click()
  await dre.getByRole('button', { name: 'Pessoal' }).click()
  await expect(dre.getByRole('row', { name: /^Salário/ })).toContainText('-R$ 800,00')
})

test('Configurações → Categorias: nova subcategoria aparece no lançamento', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/cadastros/configuracoes?aba=categorias')
  const t = page.getByRole('table', { name: 'Plano de contas' })
  await expect(t).toContainText('Operacionais')
  await t.getByRole('button', { name: 'Nova subcategoria em Operacionais' }).click()
  const d = dialog(page, 'Nova subcategoria em Operacionais')
  await d.getByLabel(/^Nome/).fill('Dedetização')
  await d.getByRole('button', { name: 'Salvar' }).click()
  await expect(toast(page, 'Subcategoria criada.')).toBeVisible()
  await t.getByRole('button', { name: /Operacionais/ }).first().click()
  await expect(t.getByRole('row', { name: /Dedetização/ })).toContainText('Despesas operacionais')

  await page.goto('/empresa/contas-pagar')
  await page.getByRole('button', { name: 'Nova conta a pagar' }).first().click()
  const f = dialog(page, 'Nova conta a pagar')
  await f.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Operacionais' })
  await expect(f.getByLabel('Subcategoria').locator('option', { hasText: 'Dedetização' })).toHaveCount(1)
})
