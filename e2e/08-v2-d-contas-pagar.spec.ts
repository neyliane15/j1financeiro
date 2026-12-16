import { test, expect, loginAs, dialog, toast, brl, rowCells, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'
import { BK_INTER, CL_BRJ, U_ARQ, addDays, br, demoClient, expectLabelValue, n, settled, todayBR } from './v2-helpers'

/** Contas a Pagar V2: fornecedor (cadastro), unidade, centro de custo de obra e conta bancária. */
const today = todayBR()
const DESC = `Instalação de forro - Camboinhas ${Date.now().toString(36)}`

test.afterAll(async () => {
  const c = await demoClient()
  await c.from('accounts_payable').delete().eq('description', DESC)
})

test('colunas Fornecedor, Unidade e Centro de custo com os dados do seed', async ({ page }) => {
  await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
  await page.goto('/empresa/contas-pagar?status=hoje')
  const table = page.getByRole('table', { name: 'Contas a Pagar' })
  await expect(table.getByRole('columnheader')).toHaveText([
    'Vencimento', 'Descrição', 'Fornecedor', 'Unidade', 'Centro de custo / Obra', 'Categoria', 'Valor', 'Status', 'Ações',
  ])
  const row = table.locator('tbody tr', { hasText: 'Material elétrico - Camboinhas' })
  const cells = await rowCells(row)
  expect(cells.slice(0, 8)).toEqual([
    `${br(today)} Comp. ${br(today)}`,
    'Material elétrico - Camboinhas Boleto · Inter PJ · Banco Inter',
    'ELETRO PIRATININGA',
    'J1 Arquitetura',
    'Obra – CAMBOINHAS',
    'Materiais',
    'R$ 1.280,50',
    'Vence hoje',
  ])
  // filtro por fornecedor
  await page.goto('/empresa/contas-pagar?status=aberto')
  await page.getByLabel('Filtrar por fornecedor').selectOption('SILFERRO')
  await expect(table.locator('tbody tr')).toHaveCount(1)
  await expect(table.locator('tbody tr')).toContainText('Ferro CA-50 - Camboinhas')
})

test('conta com fornecedor do cadastro + unidade + centro de obra + banco: entra em "Custos J1 na obra" e não mexe na caixinha', async ({ page }) => {
  const c = await demoClient()
  const before = await c.from('clients_view').select('saldo,total_saidas,custos_j1,custo_total_obra').eq('id', CL_BRJ).single()
  expect(before.error).toBeNull()
  const saldo = n(before.data!.saldo)
  const custosJ1 = n(before.data!.custos_j1)
  const due = addDays(today, 3)

  await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
  await page.goto('/empresa/contas-pagar')
  await page.getByRole('button', { name: 'Nova conta a pagar' }).first().click()
  const d = dialog(page, 'Nova conta a pagar')
  // validação: unidade obrigatória (a empresa tem unidades)
  await d.getByLabel('Descrição').fill(DESC)
  await d.getByLabel('Valor').fill('2.750,00')
  await d.getByLabel('Vencimento').fill(due)
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(d.getByText('Selecione a unidade.')).toBeVisible()

  const forn = d.getByRole('combobox', { name: 'Fornecedor' })
  await forn.fill('pinturas')
  await d.getByRole('option', { name: /PINTURAS LIMA/ }).click()
  await expect(forn).toHaveValue('PINTURAS LIMA')
  await expect(d.getByText('Cadastro', { exact: true })).toBeVisible()
  await d.getByRole('combobox', { name: /^Unidade/ }).selectOption({ label: 'J1 Arquitetura' })
  await d.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Mão de obra' })
  await d.getByLabel('Subcategoria').selectOption('free:ACABAMENTO')
  await d.getByLabel('Centro de custo').selectOption({ label: 'Obra – CAMBOINHAS' })
  await d.getByLabel('Conta bancária').selectOption({ label: 'Inter PJ · Banco Inter' })
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, 'Lançamento criado.')).toBeVisible()
  await expect(d).toBeHidden()

  // gravado com todos os vínculos (client_id preenchido pelo centro de custo da obra)
  const { data: p } = await c.from('accounts_payable_view').select('*').eq('description', DESC).single()
  const { data: party } = await c.from('parties').select('id').eq('name', 'PINTURAS LIMA').single()
  expect(p).toMatchObject({
    supplier: 'PINTURAS LIMA', party_id: party!.id, business_unit_id: U_ARQ, client_id: CL_BRJ,
    cost_center_name: 'Obra – CAMBOINHAS', bank_account_id: BK_INTER, subcategory: 'ACABAMENTO', due_date: due, status: 'pendente',
  })

  // aparece na lista com fornecedor/unidade/centro
  await page.goto('/empresa/contas-pagar?status=proximos')
  const row = page.getByRole('table', { name: 'Contas a Pagar' }).locator('tbody tr', { hasText: DESC })
  await expect(row).toContainText('PINTURAS LIMA')
  await expect(row).toContainText('J1 Arquitetura')
  await expect(row).toContainText('Obra – CAMBOINHAS')
  await expect(row).toContainText('ACABAMENTO')

  // caixinha do cliente: saldo igual, custos J1 + 2.750
  const after = await c.from('clients_view').select('saldo,total_saidas,custos_j1').eq('id', CL_BRJ).single()
  expect(n(after.data!.saldo)).toBe(saldo)
  expect(n(after.data!.total_saidas)).toBe(n(before.data!.total_saidas))
  expect(n(after.data!.custos_j1)).toBeCloseTo(custosJ1 + 2750, 2)

  await page.goto(`/cliente/${CL_BRJ}/caixa`)
  await settled(page)
  await expectLabelValue(page, 'Saldo atual', saldo)
  await expectLabelValue(page, 'Custos J1 na obra', custosJ1 + 2750)
  await page.getByRole('radio', { name: 'Custos J1 na obra' }).click()
  const custos = page.getByRole('table', { name: 'Custos J1 na obra' })
  const cr = custos.locator('tbody tr', { hasText: DESC })
  await expect(cr).toBeVisible() // rowCells não espera: aguarda a linha carregar
  expect((await rowCells(cr))).toEqual([br(due), 'Conta a pagar', 'PINTURAS LIMA', DESC, 'Mão de obra', 'Pendente', '—', brl(2750)])
  await expect(custos.locator('tfoot')).toContainText(brl(custosJ1 + 2750))
  await expectLabelValue(page, 'Custos J1', custosJ1 + 2750)
})
