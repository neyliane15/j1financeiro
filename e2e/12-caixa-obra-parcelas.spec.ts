import { test, expect, loginAs, dialog, toast, createCompany, signedClient, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Caixa da Obra: o lançamento é só de ENTRADA (saídas vêm do Orçamento comprado).
 * Entrada em parcelas vai para o Contas a Receber; cada parcela entra no caixa ao ser recebida.
 */
let co: TestCompany
let api: SupabaseClient
let clientId = ''

test.beforeAll(async () => {
  co = await createCompany(`Caixa Parcelas ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const c = await api.from('clients').insert({ name: 'Família Prado', obra_name: 'Casa Prado' }).select('id').single()
  expect(c.error).toBeNull()
  clientId = c.data!.id
})

test('entrada em 3 parcelas vai para o Contas a Receber e entra no caixa ao receber', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/caixa`)
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click()
  const d = dialog(page, 'Novo lançamento')
  await expect(d.getByRole('radio', { name: 'Saída' })).toHaveCount(0)
  await expect(d).toContainText('As saídas entram pelo Orçamento')
  await d.getByLabel('Parcelas').fill('3')
  await d.getByLabel(/^Valor total/).fill('3.000,00')
  await d.getByLabel(/^1º vencimento/).fill('2025-03-10')
  await d.getByLabel(/^Categoria/).fill('CRÉDITO')
  await d.getByLabel(/^Descrição/).fill('Aporte obra')
  await expect(d.getByTestId('plano-parcelas').locator('li')).toHaveText([
    '1/3 · 10/03/2025R$ 1.000,00',
    '2/3 · 10/04/2025R$ 1.000,00',
    '3/3 · 10/05/2025R$ 1.000,00',
  ])
  await d.getByRole('button', { name: 'Lançar parcelas' }).click()
  await expect(toast(page, '3 parcelas lançadas no Contas a Receber.')).toBeVisible()

  // nada no caixa ainda; parcelas listadas como a receber
  const pend = page.getByRole('table', { name: 'Parcelas a receber' })
  await expect(pend.locator('tbody tr')).toHaveCount(3)
  await expect(page.getByText('Nenhum lançamento', { exact: true })).toBeVisible()

  const { data } = await api
    .from('accounts_receivable')
    .select('description,amount,client_id,customer,competence_date,due_date,client_cash_category')
    .order('due_date')
  expect(data).toEqual(
    ['2025-03-10', '2025-04-10', '2025-05-10'].map((due, i) => ({
      description: `Aporte obra (${i + 1}/3)`,
      amount: 1000,
      client_id: clientId,
      customer: 'Família Prado',
      competence_date: '2025-03-10',
      due_date: due,
      client_cash_category: 'CRÉDITO',
    })),
  )

  // recebe a 1ª parcela no Contas a Receber
  await page.goto('/empresa/contas-receber?inicio=2025-03&fim=2025-05')
  const t = page.getByRole('table', { name: 'Contas a Receber' })
  await t.getByRole('button', { name: 'Receber: Aporte obra (1/3)' }).click()
  const s = dialog(page, 'Registrar recebimento')
  await s.getByLabel(/^Data do recebimento/).fill('2025-03-12')
  await s.getByRole('button', { name: 'Confirmar' }).click()
  await expect(toast(page, 'Recebimento registrado.')).toBeVisible()

  // entra no caixa, bloqueada para edição; restam 2 a receber
  await page.goto(`/cliente/${clientId}/caixa`)
  const row = page.getByRole('row', { name: /Aporte obra \(1\/3\)/ })
  await expect(row).toContainText('12/03/2025')
  await expect(row).toContainText('R$ 1.000,00')
  await expect(row.getByRole('link', { name: 'Contas a Receber' })).toBeVisible()
  await expect(row.getByRole('button', { name: /Editar lançamento \(bloqueado/ })).toBeDisabled()
  await expect(page.getByRole('table', { name: 'Parcelas a receber' }).locator('tbody tr')).toHaveCount(2)

  // estorno no Contas a Receber tira do caixa
  await page.goto('/empresa/contas-receber?inicio=2025-03&fim=2025-05')
  await t.getByRole('row', { name: /Aporte obra \(1\/3\)/ }).getByRole('button', { name: 'Estornar recebimento' }).click()
  await dialog(page, 'Estornar recebimento').getByRole('button', { name: /Estornar/ }).click()
  await expect(toast(page, 'Recebimento estornado.')).toBeVisible()
  await page.goto(`/cliente/${clientId}/caixa`)
  await expect(page.getByRole('table', { name: 'Parcelas a receber' }).locator('tbody tr')).toHaveCount(3)
  await expect(page.getByRole('row', { name: /Aporte obra \(1\/3\)/ })).toHaveCount(1) // só na lista de parcelas
})

test('entrada à vista (1 parcela) entra direto no caixa', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/caixa`)
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click()
  const d = dialog(page, 'Novo lançamento')
  await d.getByLabel(/^Data/).fill('2025-03-01')
  await d.getByLabel(/^Valor/).fill('500,00')
  await d.getByLabel(/^Categoria/).fill('CRÉDITO')
  await d.getByLabel(/^Descrição/).fill('Sinal')
  await d.getByRole('button', { name: 'Registrar' }).click()
  await expect(toast(page, 'Lançamento registrado.')).toBeVisible()
  await expect(page.getByRole('row', { name: /Sinal/ })).toContainText('R$ 500,00')
  const { data } = await api.from('client_cash_entries').select('type').eq('description', 'Sinal').single()
  expect(data!.type).toBe('entrada')
})

test('Orçamento: subcategorias dos comprados com as etapas de obra, em ordem alfabética', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/orcamento`)
  await page.getByRole('button', { name: 'Novo item' }).first().click()
  const d = dialog(page, 'Novo item do orçamento')
  const listId = await d.getByLabel('Sub-categoria').getAttribute('list')
  const got = await d.locator(`datalist[id="${listId}"] option`).evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
  expect(got).toEqual([
    'ACABAMENTO', 'ADM DE OBRA', 'BRUTO', 'CAIXA', 'DIVERSOS', 'ELÉTRICA', 'FERRO', 'FORROS E REBAIXAMENTOS', 'GÁS',
    'HIDRÁULICA', 'HIDRO SANITÁRIOS', 'IMPERMEABILIZAÇÃO', 'IMPLANTAÇÃO', 'LEGALIZAÇÃO', 'LOUÇAS E METAIS', 'LUMINÁRIAS',
    'MADEIRA', 'MÃO DE OBRA', 'MARMORARIA', 'PINTURA', 'REVESTIMENTO', 'SERVIÇOS DIVERSOS', 'SUPERVISÃO DE OBRA',
    'VIDRAÇARIA E ESQUADRIAS',
  ])
})
