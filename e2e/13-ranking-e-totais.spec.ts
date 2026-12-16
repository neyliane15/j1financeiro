import { test, expect, loginAs, dialog, toast, createCompany, signedClient, categoryId, type TestCompany } from './fixtures'
import type { Page } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Estrelas dos fornecedores (ranking de compras) e totais só dos filtrados
 * no Contas a Pagar e no Orçamento (comprados) do Caixa da Obra.
 */
let co: TestCompany
let api: SupabaseClient
let clientId = ''

test.beforeAll(async () => {
  co = await createCompany(`Ranking ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const p = await api.from('parties').insert([
    { type: 'fornecedor', name: 'Alfa Materiais' },
    { type: 'fornecedor', name: 'Beta Cimentos' },
    { type: 'fornecedor', name: 'Gama Ferragens' },
  ])
  expect(p.error).toBeNull()
  const c = await api.from('clients').insert({ name: 'Família Lima', obra_name: 'Casa Lima' }).select('id').single()
  expect(c.error).toBeNull()
  clientId = c.data!.id
})

/** Card de KPI pelo título. */
function kpi(page: Page, title: string) {
  return page.getByText(title, { exact: true }).locator('xpath=ancestor::*[contains(@class,"flex-col")][1]')
}

test('estrelas nos fornecedores: ranking na lista e no seletor', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/cadastros/fornecedores')
  const table = page.getByRole('table', { name: 'Fornecedores' })
  await expect(table.getByRole('row', { name: /Gama Ferragens/ })).toBeVisible()

  await table.getByRole('radiogroup', { name: 'Avaliação de Gama Ferragens' }).getByRole('radio', { name: '5 estrelas' }).click()
  await expect(toast(page, '"Gama Ferragens" avaliado com 5 estrelas.')).toBeVisible()
  await table.getByRole('radiogroup', { name: 'Avaliação de Beta Cimentos' }).getByRole('radio', { name: '3 estrelas' }).click()
  await expect(toast(page, '"Beta Cimentos" avaliado com 3 estrelas.')).toBeVisible()

  // ranking: melhor avaliado primeiro
  const names = () => table.locator('tbody tr td:first-child').allInnerTexts()
  await expect.poll(async () => (await names()).map((n) => n.split('\n')[0].trim())).toEqual([
    'Gama Ferragens',
    'Beta Cimentos',
    'Alfa Materiais',
  ])
  await page.reload()
  await expect(
    table.getByRole('radiogroup', { name: 'Avaliação de Gama Ferragens' }).getByRole('radio', { name: '5 estrelas' }),
  ).toHaveAttribute('aria-checked', 'true')
  const { data } = await api.from('parties').select('name,rating').order('name')
  expect(data).toEqual([
    { name: 'Alfa Materiais', rating: null },
    { name: 'Beta Cimentos', rating: 3 },
    { name: 'Gama Ferragens', rating: 5 },
  ])

  // no cadastro: campo Avaliação
  await table.getByRole('row', { name: /Alfa Materiais/ }).getByRole('button', { name: /Editar/ }).click()
  const d = dialog(page, /Editar/)
  await d.getByRole('radiogroup', { name: 'Avaliação' }).getByRole('radio', { name: '4 estrelas' }).click()
  await d.getByRole('button', { name: /Salvar/ }).click()
  await expect(d).toBeHidden()
  const { data: alfa } = await api.from('parties').select('rating').eq('name', 'Alfa Materiais').single()
  expect(alfa!.rating).toBe(4)
})

test('Contas a Pagar: filtrando por categoria/subcategoria os cards somam só os filtrados', async ({ page }) => {
  const mat = await categoryId(api, 'Materiais')
  const alu = await categoryId(api, 'Aluguel')
  const ins = await api.from('accounts_payable').insert([
    { description: 'Cimento', supplier: 'Beta Cimentos', category_id: mat, subcategory: 'CIMENTO', amount: 300, competence_date: '2025-03-05', due_date: '2025-03-05' },
    { description: 'Vergalhão', supplier: 'Gama Ferragens', category_id: mat, subcategory: 'FERRO', amount: 200, competence_date: '2025-03-06', due_date: '2025-03-06', paid_date: '2025-03-06' },
    { description: 'Aluguel março', category_id: alu, amount: 1000, competence_date: '2025-03-10', due_date: '2025-03-10' },
  ])
  expect(ins.error).toBeNull()
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-pagar?inicio=2025-03&fim=2025-03')
  await expect(kpi(page, 'Total do período')).toContainText('R$ 1.500,00')

  await page.getByLabel('Filtrar por categoria').selectOption({ label: 'Materiais' })
  await expect(kpi(page, 'Total filtrado')).toContainText('R$ 500,00')
  await expect(kpi(page, 'Total filtrado')).toContainText('2 contas')

  await page.getByLabel('Filtrar por subcategoria').selectOption('CIMENTO')
  await expect(kpi(page, 'Total filtrado')).toContainText('R$ 300,00')
  await expect(kpi(page, 'Total filtrado')).toContainText('Materiais · CIMENTO')
  await expect(page.getByRole('table', { name: 'Contas a Pagar' }).locator('tbody tr')).toHaveCount(1)

  await page.getByRole('button', { name: 'Limpar' }).click()
  await expect(kpi(page, 'Total do período')).toContainText('R$ 1.500,00')
})

test('Orçamento: filtro por categoria/subcategoria mostra o total só dos filtrados', async ({ page }) => {
  const items = await api.from('budget_items').insert([
    { client_id: clientId, description: 'Porcelanato', category: 'MATERIAL', subcategory: 'REVESTIMENTO', status: 'comprado', unit_price: 1000, item_date: '2025-03-01' },
    { client_id: clientId, description: 'Rejunte', category: 'MATERIAL', subcategory: 'REVESTIMENTO', status: 'comprado', unit_price: 100, item_date: '2025-03-02' },
    { client_id: clientId, description: 'Fiação', category: 'MATERIAL', subcategory: 'ELÉTRICA', status: 'comprado', unit_price: 400, item_date: '2025-03-03' },
    { client_id: clientId, description: 'Pintor', category: 'MÃO DE OBRA', subcategory: 'PINTURA', status: 'comprado', unit_price: 500, item_date: '2025-03-04' },
  ])
  expect(items.error).toBeNull()
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/orcamento`)
  await expect(page.getByRole('row', { name: /Porcelanato/ })).toBeVisible()
  await expect(page.getByTestId('total-filtrado')).toHaveCount(0)

  await page.getByLabel('Filtrar por categoria').selectOption('MATERIAL')
  const strip = page.getByTestId('total-filtrado')
  await expect(strip).toContainText('R$ 1.500,00')
  await expect(strip).toContainText('3 comprado(s) de 3')
  await expect(strip).toContainText('75,0%')

  await page.getByLabel('Filtrar por subcategoria').selectOption('REVESTIMENTO')
  await expect(strip).toContainText('R$ 1.100,00')
  await expect(strip).toContainText('2 comprado(s) de 2')
  await expect(strip).toContainText('55,0%')
  await expect(page.getByRole('row', { name: /Fiação/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Limpar' }).click()
  await expect(page.getByTestId('total-filtrado')).toHaveCount(0)
  await expect(page.getByRole('row', { name: /Pintor/ })).toBeVisible()
})

test('estrelas clicáveis na coluna do fornecedor no Contas a Pagar e no Orçamento', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-pagar?inicio=2025-03&fim=2025-03')
  const t = page.getByRole('table', { name: 'Contas a Pagar' })
  const stars = t.getByRole('row', { name: /Cimento/ }).getByRole('radiogroup', { name: 'Avaliação de Beta Cimentos' })
  await stars.getByRole('radio', { name: '4 estrelas' }).click()
  await expect(toast(page, '"Beta Cimentos" avaliado com 4 estrelas.')).toBeVisible()
  await expect(stars.getByRole('radio', { name: '4 estrelas' })).toHaveAttribute('aria-checked', 'true')
  // sem cadastro (Aluguel não tem fornecedor): sem estrelas
  await expect(t.getByRole('row', { name: /Aluguel março/ }).getByRole('radiogroup')).toHaveCount(0)

  const ins = await api.from('budget_items').insert({ client_id: clientId, description: 'Vergalhão 10mm', category: 'MATERIAL', supplier: 'Gama Ferragens', unit_price: 50, item_date: '2025-03-05' })
  expect(ins.error).toBeNull()
  await page.goto(`/cliente/${clientId}/orcamento`)
  await expect(
    page.getByRole('row', { name: /Vergalhão 10mm/ }).getByRole('radiogroup', { name: 'Avaliação de Gama Ferragens' }).getByRole('radio', { name: '5 estrelas' }),
  ).toHaveAttribute('aria-checked', 'true')
})
