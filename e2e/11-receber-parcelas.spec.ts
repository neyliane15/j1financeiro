import { test, expect, loginAs, dialog, toast, rowCells, createCompany, signedClient, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Contas a Receber: subcategorias Projeto/Vistoria, sem centro de custo, cliente sem
 * fornecedores/prestadores e PARCELAS (total na DRE pela competência; parcelas no fluxo).
 * Caixa da Obra: nome do cliente sugerido quando já existe no sistema.
 */
let co: TestCompany
let api: SupabaseClient

test.beforeAll(async () => {
  co = await createCompany(`Parcelas ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const p = await api.from('parties').insert([
    { type: 'fornecedor', name: 'Loja Fornecedora' },
    { type: 'prestador', name: 'Lucas Prestador' },
  ])
  expect(p.error).toBeNull()
  const c = await api.from('clients').insert({ name: 'Luana Martins', obra_name: 'Casa Luana', phone: '(21) 99888-7766', document: '123.456.789-09' })
  expect(c.error).toBeNull()
})

test('Contas a Receber: Projeto/Vistoria, sem centro de custo e cliente sem fornecedores', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-receber')
  await expect(page.getByRole('combobox', { name: 'Filtrar por centro de custo' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Nova conta a receber' }).first().click()
  const d = dialog(page, 'Nova conta a receber')
  await expect(d.getByLabel('Centro de custo')).toHaveCount(0)
  // a lista de subcategorias de sempre + PROJETO e VISTORIA, em qualquer categoria
  const sub = d.getByLabel('Subcategoria')
  const options = async () => {
    const listId = await sub.getAttribute('list')
    return d.locator(`datalist[id="${listId}"] option`).evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
  }
  for (const cat of ['Sem categoria', 'Vendas', 'Serviços', 'Rendimentos']) {
    await d.getByLabel('Categoria', { exact: true }).selectOption({ label: cat })
    await expect(sub).toHaveAttribute('list', /.+/)
    const got = await options()
    for (const n of ['CAIXA', 'LEGALIZAÇÃO', 'FERRO', 'ACABAMENTO', 'SUPERVISÃO DE OBRA', 'PROJETO', 'VISTORIA']) expect(got, cat).toContain(n)
  }

  const cliente = d.getByRole('combobox', { name: 'Cliente', exact: true })
  await cliente.fill('L')
  const list = d.getByRole('listbox')
  await expect(list.getByRole('option', { name: /Luana Martins/ })).toContainText('cliente')
  await expect(list.getByRole('option', { name: /Loja Fornecedora/ })).toHaveCount(0)
  await expect(list.getByRole('option', { name: /Lucas Prestador/ })).toHaveCount(0)
})

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })

test('Contas a Receber: parcelas — DRE com o total na competência, fluxo com as parcelas', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-receber?inicio=2025-01&fim=2025-03')
  await page.getByRole('button', { name: 'Nova conta a receber' }).first().click()
  const d = dialog(page, 'Nova conta a receber')
  await d.getByLabel('Descrição').fill('Projeto residencial')
  await d.getByRole('combobox', { name: 'Cliente', exact: true }).fill('Luana Martins')
  await d.getByRole('combobox', { name: 'Cliente', exact: true }).press('Escape')
  await d.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Serviços' })
  await d.getByLabel('Subcategoria').fill('PROJETO')
  await d.getByLabel(/^Valor/).fill('9.000,00')
  await d.getByLabel('Parcelas').fill('3')
  await d.getByLabel(/^1º vencimento/).fill('2025-01-31')
  await d.getByLabel(/^Competência/).fill('2025-01-15')
  await expect(d.getByLabel(/^Valor total/)).toBeVisible()
  const plano = d.getByTestId('plano-parcelas')
  // a 1ª parcela usa o "1º vencimento" de cima; só as demais aparecem no plano
  await expect(plano.locator('li')).toHaveText(['2/3R$ 3.000,00', '3/3R$ 3.000,00'])
  await expect(plano.getByLabel('Vencimento da parcela 1')).toHaveCount(0)
  // datas sugeridas mês a mês; o usuário escolhe a de cada parcela
  await expect(plano.getByLabel('Vencimento da parcela 2')).toHaveValue('2025-02-28')
  await expect(plano.getByLabel('Vencimento da parcela 3')).toHaveValue('2025-03-31')
  await plano.getByLabel('Vencimento da parcela 2').fill('2025-02-10')
  await plano.getByLabel('Vencimento da parcela 3').fill('2025-03-20')
  await expect(plano.getByLabel('Vencimento da parcela 2')).toHaveValue('2025-02-10')
  await page.screenshot({ path: 'docs/screenshots/22-parcelas-receber.png' })
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, '3 parcelas criadas.')).toBeVisible()

  const t = page.getByRole('table', { name: 'Contas a Receber' })
  await expect(t.getByTestId('parcela-info')).toHaveText(['Parcela 1/3', 'Parcela 2/3', 'Parcela 3/3'])
  await expect(t.locator('thead')).not.toContainText('Centro de custo')

  const { data } = await api
    .from('accounts_receivable')
    .select('description,amount,competence_date,due_date,installment_number,installment_count,subcategory')
    .order('due_date')
  expect(data).toEqual([1, 2, 3].map((n) => ({
    description: `Projeto residencial (${n}/3)`,
    amount: 3000,
    competence_date: '2025-01-15',
    due_date: ['2025-01-31', '2025-02-10', '2025-03-20'][n - 1],
    installment_number: n,
    installment_count: 3,
    subcategory: 'PROJETO',
  })))

  // recebe a 1ª parcela
  await t.getByRole('button', { name: 'Receber: Projeto residencial (1/3)' }).click()
  const s = dialog(page, 'Registrar recebimento')
  await s.getByLabel(/^Data do recebimento/).fill('2025-01-31')
  await s.getByRole('button', { name: /Confirmar|Registrar/ }).click()
  await expect(toast(page, 'Recebimento registrado.')).toBeVisible()

  // DRE: 9.000 em janeiro (competência)
  await page.goto('/empresa/dre?inicio=2025-01&fim=2025-03')
  const dre = page.getByRole('table', { name: 'DRE por mês' })
  await expect(dre).toContainText('R$ 9.000,00')
  expect((await rowCells(dre.getByRole('row', { name: 'Receita bruta', exact: false }).first())).slice(0, 5)).toEqual([
    'Receita bruta', 'R$ 9.000,00', '—', '—', 'R$ 9.000,00',
  ])

  // Fluxo realizado: só a parcela recebida; projetado: uma parcela por mês
  await page.goto('/empresa/fluxo-caixa?inicio=2025-01&fim=2025-03')
  const f = page.getByRole('table', { name: 'Fluxo de caixa mensal' })
  await expect(f.getByRole('row', { name: /Janeiro de 2025/ })).toContainText('R$ 3.000,00')
  expect((await rowCells(f.getByRole('row', { name: /Fevereiro de 2025/ }))).slice(0, 2)).toEqual(['Fevereiro de 2025', 'R$ 0,00'])
  await page.getByRole('radio', { name: 'Projetado' }).click()
  await expect(f.getByRole('row', { name: /Março de 2025/ })).toContainText('R$ 3.000,00')
  await expect(f.locator('tfoot')).toContainText('R$ 9.000,00')

  // Cadastros → Clientes: o saldo do cliente vem do Contas a Receber (em aberto; recebido de total)
  await page.goto('/cadastros/clientes')
  const saldo = page.getByRole('table', { name: 'Clientes' }).getByRole('row', { name: /Luana Martins/ }).getByTestId('saldo-receber')
  await expect(saldo).toContainText('R$ 6.000,00')
  await expect(saldo).toContainText('recebido R$ 3.000,00 de R$ 9.000,00')
  await expect(saldo).toContainText('vencido R$ 6.000,00')
  // clicar no saldo mostra exatamente as contas que formam o saldo (todos os meses)
  await saldo.getByRole('button', { name: 'R$ 6.000,00' }).click()
  const hist = dialog(page, 'Contas a receber — Luana Martins')
  const ht = hist.getByRole('table', { name: 'Contas a receber do cliente' })
  await expect(ht.locator('tbody tr')).toHaveCount(3)
  await expect(ht.locator('tbody')).toContainText('Projeto residencial (3/3)')
  await expect(ht.locator('tfoot')).toContainText('Recebido R$ 3.000,00 · Em abertoR$ 6.000,00')
  await hist.getByRole('link', { name: 'Abrir no Contas a Receber' }).click()
  await expect(page.getByPlaceholder(/^Buscar/)).toHaveValue('Luana Martins')
  await expect(page.getByRole('table', { name: 'Contas a Receber' }).getByTestId('parcela-info')).toHaveText([
    'Parcela 1/3', 'Parcela 2/3', 'Parcela 3/3',
  ])
  await page.goto('/cadastros/clientes')

  // excluir uma parcela exclui o parcelamento todo e some do saldo do cliente
  await page.goto('/empresa/contas-receber?inicio=2025-01&fim=2025-03')
  await page.getByRole('table', { name: 'Contas a Receber' }).getByRole('row', { name: /Projeto residencial \(2\/3\)/ })
    .getByRole('button', { name: 'Excluir' }).click()
  const del = page.getByRole('dialog').filter({ hasText: 'todas as 3 parcelas' })
  await del.getByRole('button', { name: 'Excluir 3 parcelas' }).click()
  await expect(toast(page, '3 parcelas excluídas.')).toBeVisible()
  expect((await api.from('accounts_receivable').select('id').ilike('description', 'Projeto residencial%')).data).toEqual([])
  await page.goto('/cadastros/clientes')
  await expect(
    page.getByRole('table', { name: 'Clientes' }).getByRole('row', { name: /Luana Martins/ }).getByTestId('saldo-receber'),
  ).toHaveText('—')
})

test('Caixa da Obra: nome do cliente já existente é sugerido e copia o contato', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/cliente')
  await page.getByRole('button', { name: 'Novo cliente' }).first().click()
  const d = dialog(page, 'Novo cliente')
  await d.getByRole('combobox', { name: /Nome do cliente/ }).fill('lua')
  const opt = d.getByRole('option', { name: /Luana Martins/ })
  await expect(opt).toContainText('cliente cadastrado')
  await opt.click()
  await expect(d.getByRole('combobox', { name: /Nome do cliente/ })).toHaveValue('Luana Martins')
  await expect(d.getByLabel('Telefone')).toHaveValue('(21) 99888-7766')
  await expect(d.getByText('Cliente já existe — contato copiado de “Casa Luana”.')).toBeVisible()
  await page.screenshot({ path: 'docs/screenshots/23-novo-cliente-sugestao.png' })
  await d.getByLabel('Obra', { exact: true }).fill('Reforma Luana')
  await d.getByRole('button', { name: 'Cadastrar cliente' }).click()
  await expect(toast(page, 'Cliente de obra cadastrado e incluído na Caixa da Obra.')).toBeVisible()
})

test('Contas a Receber: período até o mês atual mostra também os lançamentos futuros', async ({ page }) => {
  const y = new Date().getFullYear() + 1
  const ins = await api.from('accounts_receivable').insert({
    customer: 'Cliente Futuro', description: 'Parcela futura', amount: 1234, competence_date: `${y}-03-10`, due_date: `${y}-03-10`,
  })
  expect(ins.error).toBeNull()
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/contas-receber')
  await expect(page.getByText(/^Vencimento em .* e próximos$/)).toBeVisible()
  await expect(page.getByRole('table', { name: 'Contas a Receber' }).getByRole('row', { name: /Parcela futura/ })).toContainText('R$ 1.234,00')
  // período só no passado: não mostra
  await page.goto('/empresa/contas-receber?inicio=2025-01&fim=2025-03')
  await expect(page.getByRole('table', { name: 'Contas a Receber' }).getByRole('row', { name: /Parcela futura/ })).toHaveCount(0)
})

test('Clientes: histórico do cliente marca parcelamento incompleto e exclui o parcelamento', async ({ page }) => {
  const cli = await api.from('clients').insert({ name: 'Cliente Sobra', kind: 'projeto' }).select('id').single()
  expect(cli.error).toBeNull()
  const g1 = crypto.randomUUID()
  const g2 = crypto.randomUUID()
  const base = { customer: 'Cliente Sobra', competence_date: '2026-12-22', amount: 10000, installment_count: 3 }
  const ins = await api.from('accounts_receivable').insert([
    { ...base, description: 'Projeto (1/3)', due_date: '2026-12-22', installment_group: g1, installment_number: 1, received_date: '2026-12-22', received_amount: 10000 },
    { ...base, description: 'Projeto (2/3)', due_date: '2027-01-22', installment_group: g1, installment_number: 2 },
    { ...base, description: 'Projeto (3/3)', due_date: '2027-02-22', installment_group: g1, installment_number: 3 },
    // sobra: a 1/3 deste parcelamento foi excluída
    { ...base, description: 'Projeto (2/3)', due_date: '2027-03-15', installment_group: g2, installment_number: 2 },
    { ...base, description: 'Projeto (3/3)', due_date: '2027-05-14', installment_group: g2, installment_number: 3 },
  ])
  expect(ins.error).toBeNull()

  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/cadastros/clientes')
  const saldo = page.getByRole('table', { name: 'Clientes' }).getByRole('row', { name: /Cliente Sobra/ }).getByTestId('saldo-receber')
  await saldo.getByRole('button', { name: 'R$ 40.000,00' }).click()
  const hist = dialog(page, 'Contas a receber — Cliente Sobra')
  await expect(hist.getByTestId('parcelamento-incompleto')).toHaveText([
    'Parcelamento incompleto: 2 de 3 parcelas', 'Parcelamento incompleto: 2 de 3 parcelas',
  ])
  await hist.getByRole('row', { name: /15\/03\/2027/ }).getByRole('button', { name: /^Excluir/ }).click()
  const conf = dialog(page, 'Excluir conta a receber')
  await expect(conf).toContainText('Projeto (2/3) (15/03/2027), Projeto (3/3) (14/05/2027)')
  await conf.getByRole('button', { name: 'Excluir 2 parcelas' }).click()
  await expect(toast(page, '2 conta(s) excluída(s).')).toBeVisible()
  await expect(hist.locator('tbody tr')).toHaveCount(3)
  await expect(hist.getByTestId('parcelamento-incompleto')).toHaveCount(0)
  await expect(hist.locator('tfoot')).toContainText('R$ 20.000,00')
  await hist.getByRole('button', { name: 'Fechar', exact: true }).last().click()
  await expect(saldo).toContainText('recebido R$ 10.000,00 de R$ 30.000,00')
})
