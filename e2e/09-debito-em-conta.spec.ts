import { test, expect, loginAs, dialog, toast, createCompany, signedClient, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Forma de pagamento "Débito em conta": exige o banco e mostra o banco nas listas
 * (Contas a Pagar, Caixa da Obra e Orçamento). Também cobre a retirada do status "Orçado"
 * e o novo nome do menu ("Caixa da Obra").
 */
let co: TestCompany
let api: SupabaseClient
let clientId = ''
let bankId = ''

test.beforeAll(async () => {
  co = await createCompany(`Debito ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const b = await api.from('bank_accounts').insert({ name: 'Conta Obras', bank_name: '341 – Itaú Unibanco' }).select('id').single()
  expect(b.error).toBeNull()
  bankId = b.data!.id
  const c = await api.from('clients').insert({ name: 'Família Souza', obra_name: 'Casa Souza' }).select('id').single()
  expect(c.error).toBeNull()
  clientId = c.data!.id
  const e = await api.from('client_cash_entries').insert({ client_id: clientId, category: 'CRÉDITO', type: 'entrada', amount: 5000 })
  expect(e.error).toBeNull()
})

test('Contas a Pagar: Débito em conta exige o banco e mostra o banco na lista', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-pagar')
  await page.getByRole('button', { name: 'Nova conta a pagar' }).first().click()
  const d = dialog(page, 'Nova conta a pagar')
  await d.getByLabel('Descrição').fill('Tarifa bancária')
  await d.getByLabel('Valor').fill('89,90')
  await d.getByLabel('Vencimento').fill('2026-12-20')
  await d.getByLabel('Forma de pagamento').selectOption('Débito em conta')
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(d.getByText('Selecione o banco debitado.')).toBeVisible()
  await d.getByLabel(/^Banco debitado/).selectOption({ label: 'Conta Obras · 341 – Itaú Unibanco' })
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, 'Lançamento criado.')).toBeVisible()

  const row = page.getByRole('table', { name: 'Contas a Pagar' }).locator('tbody tr', { hasText: 'Tarifa bancária' })
  await expect(row.getByTestId('pgto-info')).toHaveText('Débito em conta · Conta Obras · 341 – Itaú Unibanco')
  const { data } = await api.from('accounts_payable').select('payment_method,bank_account_id').eq('description', 'Tarifa bancária').single()
  expect(data).toEqual({ payment_method: 'Débito em conta', bank_account_id: bankId })
})

test('Caixa da Obra e Orçamento: Débito em conta com banco; sem status "Orçado"; menu renomeado', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)

  // menu
  const tabs = page.getByRole('navigation', { name: 'Seções' })
  await expect(tabs.getByRole('link', { name: 'Caixa da Obra', exact: true })).toBeVisible()
  await expect(tabs.getByRole('link', { name: 'Cliente', exact: true })).toHaveCount(0)

  // orçamento: só Comprado/Cancelado; débito em conta exige o banco
  await page.goto(`/cliente/${clientId}/orcamento`)
  await expect(page.getByRole('heading', { name: 'Orçamento', exact: true })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Total orçado')
  await page.getByRole('button', { name: 'Novo item' }).first().click()
  let d = dialog(page, 'Novo item do orçamento')
  await expect(d.getByRole('radio')).toHaveText(['Comprado', 'Cancelado'])
  await d.getByLabel(/^Item \/ descrição/).fill('Porcelanato')
  await d.getByLabel(/^Valor/).fill('1.200,00')
  await d.getByLabel('Forma de pagamento').selectOption('Débito em conta')
  await d.getByRole('button', { name: 'Adicionar item' }).click()
  await expect(d.getByText('Selecione a conta debitada.')).toBeVisible()
  await d.getByLabel(/^Banco debitado/).selectOption(bankId)
  await d.getByRole('button', { name: 'Adicionar item' }).click()
  await expect(toast(page, 'Item registrado e abatido no caixa da obra.')).toBeVisible()
  await expect(page.getByRole('row', { name: /Porcelanato/ })).toContainText('Débito em contaConta Obras · 341 – Itaú Unibanco')

  // caixa da obra: a saída gerada herda o banco; lançamento manual com débito em conta
  await page.goto(`/cliente/${clientId}/caixa`)
  await expect(page.getByRole('heading', { name: 'Caixa da Obra' })).toBeVisible()
  await expect(page.getByRole('row', { name: /Orçamento: Porcelanato/ })).toContainText('Conta Obras · 341 – Itaú Unibanco')
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click()
  d = dialog(page, 'Novo lançamento')
  await expect(d.getByRole('radio', { name: 'Saída' })).toHaveCount(0)
  await d.getByLabel(/^Valor/).fill('300,00')
  await d.getByLabel(/^Categoria/).fill('CRÉDITO')
  await d.getByLabel('Descrição').fill('Taxa de boleto')
  await d.getByLabel('Forma de pagamento').selectOption('Débito em conta')
  await d.getByRole('button', { name: 'Registrar' }).click()
  await expect(d.getByText('Selecione a conta bancária.')).toBeVisible()
  await d.getByLabel(/^Banco creditado/).selectOption(bankId)
  await d.getByRole('button', { name: 'Registrar' }).click()
  await expect(toast(page, 'Lançamento registrado.')).toBeVisible()
  await expect(page.getByRole('row', { name: /Taxa de boleto/ })).toContainText('Débito em contaConta Obras · 341 – Itaú Unibanco')

  const { data } = await api.from('client_cash_view').select('bank_account_id,bank_account_name').eq('client_id', clientId).not('bank_account_id', 'is', null)
  expect(data).toHaveLength(2)
})
