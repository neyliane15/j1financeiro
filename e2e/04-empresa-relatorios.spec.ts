import { test, expect, loginAs, dialog, toast, rowCells, createCompany, signedClient, categoryId, type TestCompany } from './fixtures'
import type { Page } from '@playwright/test'

/**
 * Relatórios com valores calculados à mão (jan–mar/2025):
 *
 * Contas a receber
 *   R1 Serviços  10.000  comp 10/01  recebido 05/02
 *   R2 Serviços   5.000  comp 10/02  em aberto
 *   R3 Rendimentos 2.000 comp 05/03  recebido 05/03
 * Contas a pagar
 *   P1 Materiais        3.000  comp 15/01  pago 15/01
 *   P2 Aluguel          1.500  comp 01/02  pago 01/03 por 1.450
 *   P2 = Cto › Aluguel (plano de contas)
 *   P3 Impostos (4.2)     800  comp 20/01  em aberto   -> Deduções
 *   P4 IRPJ/CSLL          600  comp 10/03  pago 10/03  (categoria criada no teste, linha Impostos)
 *   P5 Tarifas Bancárias  100  comp 15/02  pago 15/02
 * Lançamentos avulsos
 *   T1 entrada Vendas    700  20/03   (API)
 *   T2 saída Marketing   250  25/03   (criado pela UI no teste)
 *
 * Fluxo de caixa: jan 0/3.000/-3.000 (acum -3.000); fev 10.000/100/9.900 (6.900); mar 2.700/2.300/400 (7.300)
 * DRE: jan RB 10.000, ded 800, custos 3.000 => 6.200; fev RB 5.000, desp.op 1.500, fin -100 => 3.400;
 *      mar RB 700, desp.op 250, fin +2.000, impostos 600 => 1.850; total 11.450
 * DRE x Caixa: diferenças 9.200 / -6.500 / 1.450; total 4.150
 */
let co: TestCompany
const PERIOD = 'inicio=2025-01&fim=2025-03'

test.beforeAll(async () => {
  co = await createCompany()
  const { client } = await signedClient(co.email, co.password)
  const cat = async (n: string) => categoryId(client, n)
  const [serv, rend, mat, alu, ded, juros, vendas] = await Promise.all(
    ['Serviços', 'Rendimentos', 'Materiais', 'Aluguel', 'Impostos', 'Tarifas Bancárias', 'Vendas'].map(cat),
  )
  const ir = await client
    .from('categories')
    .insert({ company_id: co.companyId, name: 'IRPJ/CSLL', type: 'despesa', dre_group: 'impostos' })
    .select('id')
    .single()
  expect(ir.error).toBeNull()
  const irpj = ir.data!.id as string
  const r = await client.from('accounts_receivable').insert([
    { description: 'R1', category_id: serv, amount: 10000, competence_date: '2025-01-10', due_date: '2025-01-20', received_date: '2025-02-05' },
    { description: 'R2', category_id: serv, amount: 5000, competence_date: '2025-02-10', due_date: '2025-02-20' },
    { description: 'R3', category_id: rend, amount: 2000, competence_date: '2025-03-05', due_date: '2025-03-05', received_date: '2025-03-05' },
  ])
  expect(r.error).toBeNull()
  const p = await client.from('accounts_payable').insert([
    { description: 'P1', category_id: mat, amount: 3000, competence_date: '2025-01-15', due_date: '2025-01-15', paid_date: '2025-01-15' },
    { description: 'P2', category_id: alu, amount: 1500, competence_date: '2025-02-01', due_date: '2025-02-28', paid_date: '2025-03-01', paid_amount: 1450 },
    { description: 'P3', category_id: ded, amount: 800, competence_date: '2025-01-20', due_date: '2025-02-10' },
    { description: 'P4', category_id: irpj, amount: 600, competence_date: '2025-03-10', due_date: '2025-03-10', paid_date: '2025-03-10' },
    { description: 'P5', category_id: juros, amount: 100, competence_date: '2025-02-15', due_date: '2025-02-15', paid_date: '2025-02-15' },
  ])
  expect(p.error).toBeNull()
  const t = await client.from('cash_transactions').insert([
    { description: 'T1 venda avulsa', category_id: vendas, type: 'entrada', amount: 700, transaction_date: '2025-03-20' },
  ])
  expect(t.error).toBeNull()
})

async function open(page: Page, path: string) {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(path)
}

test.describe.serial('Relatórios da empresa', () => {
  test('lançamento avulso pela UI + Fluxo de Caixa', async ({ page }) => {
    await open(page, `/empresa/fluxo-caixa?${PERIOD}`)
    await expect(page.getByRole('heading', { name: 'Fluxo de Caixa' })).toBeVisible()

    await page.getByRole('button', { name: 'Novo lançamento' }).click()
    const d = dialog(page, 'Novo lançamento avulso')
    await d.getByRole('button', { name: 'Saída' }).click()
    await d.getByLabel(/^Descrição/).fill('T2 campanha')
    await d.getByLabel(/^Data/).fill('2025-03-25')
    await d.getByLabel(/^Valor/).fill('25000')
    await d.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Marketing' })
    await d.getByRole('button', { name: 'Cadastrar' }).click()
    await expect(toast(page, 'Lançamento criado.')).toBeVisible()

    const avulsos = page.getByRole('table', { name: 'Lançamentos avulsos' })
    expect(await rowCells(avulsos.getByRole('row', { name: /T2 campanha/ }))).toEqual(['25/03/2025', 'T2 campanha', 'Marketing', '—', 'Saída', '−R$ 250,00', ''])
    expect(await rowCells(avulsos.getByRole('row', { name: /T1 venda/ }))).toEqual(['20/03/2025', 'T1 venda avulsa', 'Vendas', '—', 'Entrada', '+R$ 700,00', ''])

    const t = page.getByRole('table', { name: 'Fluxo de caixa mensal' })
    await expect(t.getByRole('row', { name: /Março de 2025/ })).toContainText('R$ 7.300,00')
    expect(await rowCells(t.getByRole('row', { name: /Saldo anterior/ }))).toEqual(['Saldo anterior ao período', 'R$ 0,00'])
    expect(await rowCells(t.getByRole('row', { name: /Janeiro de 2025/ }))).toEqual(['Janeiro de 2025', 'R$ 0,00', 'R$ 3.000,00', '-R$ 3.000,00', '-R$ 3.000,00'])
    expect(await rowCells(t.getByRole('row', { name: /Fevereiro de 2025/ }))).toEqual(['Fevereiro de 2025', 'R$ 10.000,00', 'R$ 100,00', 'R$ 9.900,00', 'R$ 6.900,00'])
    expect(await rowCells(t.getByRole('row', { name: /Março de 2025/ }))).toEqual(['Março de 2025', 'R$ 2.700,00', 'R$ 2.300,00', 'R$ 400,00', 'R$ 7.300,00'])
    expect(await rowCells(t.locator('tfoot tr'))).toEqual(['Total', 'R$ 12.700,00', 'R$ 5.400,00', 'R$ 7.300,00', 'R$ 7.300,00'])

    // Projetado: inclui R2 (5.000 a receber em fev) e P3 (800 a pagar em fev)
    await page.getByRole('radio', { name: 'Projetado' }).click()
    await expect(t.getByRole('row', { name: /Fevereiro de 2025/ })).toContainText('R$ 14.100,00')
    expect(await rowCells(t.getByRole('row', { name: /Fevereiro de 2025/ }))).toEqual([
      'Fevereiro de 2025', 'R$ 10.000,00', 'R$ 5.000,00', 'R$ 100,00', 'R$ 800,00', 'R$ 14.100,00', 'R$ 11.100,00',
    ])

    // Período seguinte: saldo anterior = 7.300
    await page.goto('/empresa/fluxo-caixa?inicio=2025-04&fim=2025-04')
    await expect(page.getByRole('table', { name: 'Fluxo de caixa mensal' })).toContainText('R$ 7.300,00')
    expect(await rowCells(page.getByRole('table', { name: 'Fluxo de caixa mensal' }).getByRole('row', { name: /Saldo anterior/ }))).toEqual([
      'Saldo anterior ao período', 'R$ 7.300,00',
    ])
  })

  test('DRE por competência', async ({ page }) => {
    await open(page, `/empresa/dre?${PERIOD}`)
    const t = page.getByRole('table', { name: 'DRE por mês' })
    const line = async (label: string) => (await rowCells(t.getByRole('row', { name: label, exact: false }).first())).slice(0, 5)
    await expect(t).toContainText('R$ 15.700,00')
    expect(await line('Receita bruta')).toEqual(['Receita bruta', 'R$ 10.000,00', 'R$ 5.000,00', 'R$ 700,00', 'R$ 15.700,00'])
    expect(await line('(−) Deduções')).toEqual(['(−) Deduções', '-R$ 800,00', '—', '—', '-R$ 800,00'])
    expect(await line('= Receita líquida')).toEqual(['= Receita líquida', 'R$ 9.200,00', 'R$ 5.000,00', 'R$ 700,00', 'R$ 14.900,00'])
    expect(await line('(−) Custos')).toEqual(['(−) Custos', '-R$ 3.000,00', '—', '—', '-R$ 3.000,00'])
    expect(await line('= Lucro bruto')).toEqual(['= Lucro bruto', 'R$ 6.200,00', 'R$ 5.000,00', 'R$ 700,00', 'R$ 11.900,00'])
    expect(await line('(−) Despesas operacionais')).toEqual(['(−) Despesas operacionais', '—', '-R$ 1.500,00', '-R$ 250,00', '-R$ 1.750,00'])
    expect(await line('= Resultado operacional')).toEqual(['= Resultado operacional', 'R$ 6.200,00', 'R$ 3.500,00', 'R$ 450,00', 'R$ 10.150,00'])
    expect(await line('(+/−) Resultado financeiro')).toEqual(['(+/−) Resultado financeiro', '—', '-R$ 100,00', 'R$ 2.000,00', 'R$ 1.900,00'])
    expect(await line('(−) Impostos')).toEqual(['(−) Impostos', '—', '—', '-R$ 600,00', '-R$ 600,00'])
    expect(await line('= Resultado líquido')).toEqual(['= Resultado líquido', 'R$ 6.200,00', 'R$ 3.400,00', 'R$ 1.850,00', 'R$ 11.450,00'])

    // detalhamento por categoria
    await t.getByRole('button', { name: '(−) Despesas operacionais' }).click()
    expect((await rowCells(t.getByRole('row', { name: /^Cto/ }))).slice(0, 5)).toEqual(['Cto', '—', '-R$ 1.500,00', '—', '-R$ 1.500,00'])
    await t.getByRole('button', { name: 'Cto' }).click()
    expect((await rowCells(t.getByRole('row', { name: /^Aluguel/ }))).slice(0, 5)).toEqual(['Aluguel', '—', '-R$ 1.500,00', '—', '-R$ 1.500,00'])
    expect((await rowCells(t.getByRole('row', { name: /^Marketing/ }))).slice(0, 5)).toEqual(['Marketing', '—', '—', '-R$ 250,00', '-R$ 250,00'])
  })

  test('DRE x Caixa', async ({ page }) => {
    await open(page, `/empresa/comparativo?${PERIOD}`)
    const t = page.getByRole('table', { name: 'Comparativo mensal DRE x Caixa' })
    await expect(t).toContainText('R$ 11.450,00')
    const first4 = async (re: RegExp) => (await rowCells(t.getByRole('row', { name: re }))).slice(0, 4)
    expect(await first4(/Janeiro de 2025/)).toEqual(['Janeiro de 2025', 'R$ 6.200,00', '-R$ 3.000,00', 'R$ 9.200,00'])
    expect(await first4(/Fevereiro de 2025/)).toEqual(['Fevereiro de 2025', 'R$ 3.400,00', 'R$ 9.900,00', '-R$ 6.500,00'])
    expect(await first4(/Março de 2025/)).toEqual(['Março de 2025', 'R$ 1.850,00', 'R$ 400,00', 'R$ 1.450,00'])
    expect((await rowCells(t.locator('tfoot tr'))).slice(0, 4)).toEqual(['Total', 'R$ 11.450,00', 'R$ 7.300,00', 'R$ 4.150,00'])
  })

  test('editar e excluir lançamento avulso atualiza o fluxo', async ({ page }) => {
    await open(page, `/empresa/fluxo-caixa?${PERIOD}`)
    const avulsos = page.getByRole('table', { name: 'Lançamentos avulsos' })
    await avulsos.getByRole('row', { name: /T2 campanha/ }).getByRole('button', { name: 'Editar' }).click()
    const d = dialog(page, 'Editar lançamento')
    await d.getByLabel(/^Valor/).fill('35000')
    await d.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Lançamento atualizado.')).toBeVisible()
    const t = page.getByRole('table', { name: 'Fluxo de caixa mensal' })
    await expect(t.getByRole('row', { name: /Março de 2025/ })).toContainText('R$ 2.400,00')

    await avulsos.getByRole('row', { name: /T2 campanha/ }).getByRole('button', { name: 'Excluir' }).click()
    await dialog(page, 'Excluir lançamento').getByRole('button', { name: 'Excluir' }).click()
    await expect(toast(page, 'Lançamento excluído.')).toBeVisible()
    await expect(t.getByRole('row', { name: /Março de 2025/ })).toContainText('R$ 650,00')
    expect(await rowCells(t.getByRole('row', { name: /Março de 2025/ }))).toEqual(['Março de 2025', 'R$ 2.700,00', 'R$ 2.050,00', 'R$ 650,00', 'R$ 7.550,00'])
  })
})
