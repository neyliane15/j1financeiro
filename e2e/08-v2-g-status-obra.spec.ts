import { test, expect, loginAs, dialog, toast, createCompany, signedClient, type TestCompany } from './fixtures'
import { addDays, br, todayBR } from './v2-helpers'
import type { Page } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'

/** Status da obra (CONTRATO_V2 §5): concluir → Arquivo de obras + somente leitura; reabrir; inativar. */
let co: TestCompany
let api: SupabaseClient
let clientId = ''
const today = todayBR()
const start = addDays(today, -40)

test.beforeAll(async () => {
  co = await createCompany(`Obras ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const c = await api.from('clients').insert({ name: 'Família Prado', obra_name: 'Casa Prado', cash_number: '010', start_date: start }).select('id').single()
  expect(c.error).toBeNull()
  clientId = c.data!.id
  const e = await api.from('client_cash_entries').insert([
    { client_id: clientId, entry_date: start, category: 'CRÉDITO', subcategory: 'CAIXA', description: 'Aporte inicial', type: 'entrada', amount: 20000 },
    { client_id: clientId, entry_date: addDays(start, 2), category: 'MATERIAL', subcategory: 'BRUTO', supplier: 'CAZZAMAR', description: 'Cimento', type: 'saida', amount: 3500.25 },
  ])
  expect(e.error).toBeNull()
  const b = await api.from('budget_items').insert({ client_id: clientId, description: 'Esquadrias', category: 'MATERIAL', unit_price: 1000, status: 'orcado' })
  expect(b.error).toBeNull()
  // custo J1 alocado na obra (entra no custo total, não no saldo)
  const { data: cc } = await api.from('cost_centers').select('id').eq('client_id', clientId).single()
  await api.from('accounts_payable').insert({ description: 'Mão de obra própria', amount: 1200, due_date: today, cost_center_id: cc!.id })
})


async function expectReadOnly(page: Page, banner: RegExp) {
  await page.goto(`/cliente/${clientId}/caixa`)
  await expect(page.getByRole('status').filter({ hasText: banner })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reabrir obra' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Novo lançamento' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Importar planilha' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Editar lançamento/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Excluir lançamento/ })).toHaveCount(0)
  await expect(page.getByLabel('Somente leitura').first()).toBeVisible()
  // exportar continua disponível
  await expect(page.getByRole('button', { name: 'Exportar Excel' })).toBeEnabled()
  await page.goto(`/cliente/${clientId}/orcamento`)
  await expect(page.getByRole('status').filter({ hasText: banner })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Novo item' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Editar/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Marcar como comprado/ })).toHaveCount(0)
  await expect(page.locator('main')).toContainText('Esquadrias')
}

test('concluir obra → Arquivo (datas e totais), caixa/orçamento somente leitura, reabrir; inativar idem', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/cliente')
  await expect(page.getByRole('heading', { name: 'Família Prado' })).toBeVisible()

  // ---------- concluir ----------
  await page.getByRole('button', { name: 'Status da obra Família Prado: Ativo' }).click()
  await page.getByRole('menuitem', { name: 'Concluir obra' }).click()
  const d = dialog(page, 'Concluir obra')
  await d.getByLabel('Data de conclusão').fill(addDays(start, -1))
  await d.getByRole('button', { name: 'Concluir obra' }).click()
  await expect(d.getByText(`A conclusão não pode ser antes do início (${br(start)}).`)).toBeVisible()
  await d.getByLabel('Data de conclusão').fill(today)
  await d.getByRole('button', { name: 'Concluir obra' }).click()
  await expect(toast(page, 'Obra "Família Prado" concluída.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Família Prado' })).toHaveCount(0)
  await expect(page.getByText('Nenhuma obra ativa')).toBeVisible()
  expect((await api.from('clients').select('status,active,end_date').eq('id', clientId).single()).data).toEqual({
    status: 'concluido', active: false, end_date: today,
  })

  // ---------- arquivo ----------
  await page.getByRole('link', { name: 'Arquivo de obras' }).first().click()
  await expect(page).toHaveURL(/\/cliente\/arquivo/)
  await expect(page.getByRole('radio', { name: 'Concluídas (1)' })).toHaveAttribute('aria-checked', 'true')
  const list = page.getByRole('list', { name: 'Obras' })
  await expect(list.getByRole('heading', { name: 'Família Prado' })).toBeVisible()
  const txt = (await list.innerText()).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ')
  expect(txt).toContain('Obra Casa Prado')
  expect(txt).toContain('Concluído')
  expect(txt).toContain('Caixa 010')
  expect(txt).toContain(`Início Conclusão ${br(start)}`)
  expect(txt).toContain(`Início Conclusão ${br(start)} 40 dias ${br(today)}`)
  expect(txt).toContain(br(today))
  expect(txt).toContain('Aportes R$ 20.000,00 Gastos R$ 3.500,25 Custo total R$ 4.700,25 Saldo final R$ 16.499,75')
  await expect(page.getByRole('radio', { name: 'Inativas (0)' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Todas (1)' })).toBeVisible()
  await page.getByLabel('Buscar obra').fill('inexistente')
  await expect(list.getByRole('heading', { name: 'Família Prado' })).toHaveCount(0)
  await page.getByLabel('Buscar obra').fill('prado')
  await expect(list.getByRole('heading', { name: 'Família Prado' })).toBeVisible()

  await expectReadOnly(page, new RegExp(`Obra concluída em ${br(today).replace(/\//g, '\\/')} — somente leitura`))
  // backend também protege? (não: a regra é de UI) — o seletor de cliente agrupa por status
  await page.goto(`/cliente/${clientId}/caixa`)
  await page.getByRole('button', { name: 'Reabrir obra' }).click()
  await expect(toast(page, 'Obra "Família Prado" em andamento.')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'somente leitura' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Novo lançamento' })).toBeVisible()
  expect((await api.from('clients').select('status,end_date').eq('id', clientId).single()).data).toEqual({ status: 'em_andamento', end_date: null })
  await page.goto('/cliente')
  await expect(page.getByRole('region', { name: 'Em andamento' }).getByRole('heading', { name: 'Família Prado' })).toBeVisible()
  await page.goto('/cliente/arquivo')
  await expect(page.getByRole('radio', { name: 'Concluídas (0)' })).toBeVisible()
  await expect(page.getByText('Nenhuma obra concluída')).toBeVisible()

  // ---------- inativar ----------
  await page.goto('/cliente')
  await page.getByRole('button', { name: 'Status da obra Família Prado: Em andamento' }).click()
  await page.getByRole('menuitem', { name: 'Inativar' }).click()
  await expect(toast(page, 'Obra "Família Prado" inativada.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Família Prado' })).toHaveCount(0)
  await page.goto('/cliente/arquivo')
  await page.getByRole('radio', { name: 'Inativas (1)' }).click()
  await expect(page.getByRole('list', { name: 'Obras' })).toContainText('Inativo')
  await expectReadOnly(page, /Obra inativa — somente leitura/)
  // reativar pelo menu do Arquivo
  await page.goto('/cliente/arquivo')
  await page.getByRole('radio', { name: 'Inativas (1)' }).click()
  await page.getByRole('button', { name: 'Status da obra Família Prado: Inativo' }).click()
  await page.getByRole('menuitem', { name: 'Reativar' }).click()
  await expect(toast(page, 'Obra "Família Prado" reativada.')).toBeVisible()
  await page.goto('/cliente')
  await expect(page.getByRole('heading', { name: 'Família Prado' })).toBeVisible()
})
