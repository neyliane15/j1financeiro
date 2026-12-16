import { test, expect, loginAs, dialog, toast, createCompany, signedClient, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Caixa da Obra: o lançamento é só de ENTRADA (saídas vêm do Orçamento comprado),
 * com tipo de entrada, valor, data e forma em que foi creditado.
 * Parcelas já lançadas no Contas a Receber entram no caixa quando recebidas.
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

test('parcelas lançadas antes no Contas a Receber entram no caixa ao receber', async ({ page }) => {
  // o modal do caixa não cria mais parcelas; as que já existiam (0009) continuam sincronizando
  const group = crypto.randomUUID()
  const ins = await api.from('accounts_receivable').insert(
    ['2025-03-10', '2025-04-10', '2025-05-10'].map((due, i) => ({
      client_id: clientId,
      customer: 'Família Prado',
      description: `Aporte obra (${i + 1}/3)`,
      amount: 1000,
      competence_date: '2025-03-10',
      due_date: due,
      client_cash_category: 'CRÉDITO',
      installment_group: group,
      installment_number: i + 1,
      installment_count: 3,
    })),
  )
  expect(ins.error).toBeNull()
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/caixa`)

  // nada no caixa ainda; parcelas listadas como a receber
  const pend = page.getByRole('table', { name: 'Parcelas a receber' })
  await expect(pend.locator('tbody tr')).toHaveCount(3)
  await expect(page.getByText('Nenhum lançamento', { exact: true })).toBeVisible()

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

test('entrada: só tipo de entrada, valor, data e forma em que foi creditado', async ({ page }) => {
  const b = await api.from('bank_accounts').insert({ name: 'Conta Obra', bank_name: '001 – Banco do Brasil' }).select('id').single()
  expect(b.error).toBeNull()
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/caixa`)
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click()
  const d = dialog(page, 'Nova entrada')
  await expect(d).toContainText('As saídas entram pelo Orçamento')
  const labels = await d.locator('label').allInnerTexts()
  expect(labels.map((l) => l.replace(/\s*\*$/, '').trim())).toEqual(['Tipo de entrada', 'Valor', 'Data', 'Forma em que foi creditado'])
  await d.getByLabel(/^Tipo de entrada/).fill('SINAL')
  await d.getByLabel(/^Valor/).fill('500,00')
  await d.getByLabel(/^Data/).fill('2025-03-01')
  await d.getByLabel('Forma em que foi creditado').selectOption('PIX')
  await d.getByLabel(/^Banco creditado/).selectOption(b.data!.id)
  await d.getByRole('button', { name: 'Registrar entrada' }).click()
  await expect(toast(page, 'Lançamento registrado.')).toBeVisible()
  await expect(page.getByRole('row', { name: /SINAL/ })).toContainText('R$ 500,00')
  const { data } = await api.from('client_cash_entries').select('type,category,payment_method,entry_date,bank_account_id').eq('category', 'SINAL').single()
  expect(data).toEqual({ type: 'entrada', category: 'SINAL', payment_method: 'PIX', entry_date: '2025-03-01', bank_account_id: b.data!.id })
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
