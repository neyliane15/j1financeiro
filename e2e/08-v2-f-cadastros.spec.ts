import { test, expect, loginAs, dialog, toast, rowCells, createCompany, signedClient, type TestCompany } from './fixtures'
import { br, todayBR } from './v2-helpers'
import type { Page } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'

/** Cadastros (CONTRATO_V2 §4): fornecedores, colaboradores, prestadores, configurações e clientes. Empresa nova. */
let co: TestCompany
let api: SupabaseClient
const year = todayBR().slice(0, 4)

test.beforeAll(async () => {
  co = await createCompany(`Cadastros ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
})

async function confirmDelete(page: Page, title: string) {
  const d = dialog(page, title)
  await d.getByRole('button', { name: 'Excluir' }).click()
  await expect(d).toBeHidden()
}

test('fornecedor: CRUD com máscaras, PIX, dados bancários, inativar e total pago no ano', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.getByRole('link', { name: 'Cadastros' }).first().click()
  await expect(page).toHaveURL(/\/cadastros\/clientes/)
  await page.getByRole('link', { name: 'Fornecedores', exact: true }).first().click()
  await expect(page.getByRole('heading', { name: 'Fornecedores', exact: true })).toBeVisible()
  await expect(page.getByText('Nenhum fornecedor cadastrado')).toBeVisible()

  await page.getByRole('button', { name: 'Novo fornecedor' }).first().click()
  const d = dialog(page, 'Novo fornecedor')
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(d.getByText('Informe o nome.')).toBeVisible()
  await d.getByLabel('Nome').fill('Casa do Construtor Ltda')
  await d.getByLabel('CPF / CNPJ').fill('123')
  await d.getByLabel('E-mail').fill('email-invalido')
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(d.getByText('CPF deve ter 11 dígitos e CNPJ 14 dígitos.')).toBeVisible()
  await expect(d.getByText('E-mail inválido.')).toBeVisible()
  await d.getByLabel('CPF / CNPJ').fill('12345678000190')
  await expect(d.getByLabel('CPF / CNPJ')).toHaveValue('12.345.678/0001-90')
  await d.getByLabel('Telefone').fill('21987654321')
  await expect(d.getByLabel('Telefone')).toHaveValue('(21) 98765-4321')
  await d.getByLabel('E-mail').fill('Vendas@CasaDoConstrutor.com')
  await d.getByLabel('Ramo / produtos').fill('Material de construção')
  await d.getByLabel('Chave PIX').fill('12.345.678/0001-90')
  await d.getByLabel('Banco').fill('Itaú')
  await d.getByLabel('Agência').fill('0912a')
  await expect(d.getByLabel('Agência')).toHaveValue('0912')
  await d.getByLabel('Conta').fill('45871-3')
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, 'Fornecedor cadastrado.')).toBeVisible()

  const table = page.getByRole('table', { name: 'Fornecedores' })
  const row = table.locator('tbody tr', { hasText: 'Casa do Construtor Ltda' })
  expect((await rowCells(row)).slice(0, 7)).toEqual([
    'Casa do Construtor Ltda 12.345.678/0001-90',
    '', // Avaliação (estrelas, ainda sem nota)
    'Material de construção',
    '(21) 98765-4321 vendas@casadoconstrutor.com',
    'PIX 12.345.678/0001-90 Itaú · ag. 0912 · cc 45871-3',
    'Ativo',
    'R$ 0,00',
  ])

  // pagamento no ano com o cadastro → total pago
  const { data: p } = await api.from('parties').select('id,type,company_id').eq('name', 'Casa do Construtor Ltda').single()
  expect(p).toMatchObject({ type: 'fornecedor', company_id: co.companyId })
  const ins = await api.from('accounts_payable').insert([
    { description: 'Cimento', amount: 800, due_date: `${year}-01-10`, paid_date: `${year}-01-10`, paid_amount: 780, party_id: p!.id },
    { description: 'Areia', amount: 300, due_date: `${year}-02-10`, party_id: p!.id },
  ])
  expect(ins.error).toBeNull()
  await page.reload()
  await expect(row).toContainText('R$ 780,00')
  await expect(row).toContainText('1 pagamento(s)')
  await expect(page.getByText(`Total pago em ${year}`)).toBeVisible()

  // editar
  await page.getByRole('button', { name: 'Editar Casa do Construtor Ltda' }).click()
  const e = dialog(page, 'Editar fornecedor')
  await expect(e.getByLabel('Telefone')).toHaveValue('(21) 98765-4321')
  await e.getByLabel('Nome').fill('Casa do Construtor')
  await e.getByRole('button', { name: 'Salvar alterações' }).click()
  await expect(toast(page, 'Fornecedor atualizado.')).toBeVisible()
  const row2 = table.locator('tbody tr', { hasText: 'Casa do Construtor' })
  await expect(row2).toHaveCount(1)
  // o texto das contas vinculadas não muda (histórico), mas o cadastro sim
  expect((await api.from('accounts_payable').select('supplier').eq('description', 'Cimento').single()).data!.supplier).toBe('Casa do Construtor Ltda')

  // busca
  await page.getByLabel('Buscar fornecedores').fill('xyz')
  await expect(page.getByText('Nenhum cadastro corresponde aos filtros.')).toBeVisible()
  await page.getByLabel('Buscar fornecedores').fill('12.345')
  await expect(row2).toBeVisible()
  await page.getByLabel('Buscar fornecedores').fill('')

  // inativar → some de "Ativos", aparece em "Inativos"
  await page.getByRole('button', { name: 'Inativar Casa do Construtor' }).click()
  await expect(toast(page, '"Casa do Construtor" inativado.')).toBeVisible()
  await expect(row2).toHaveCount(0)
  await page.getByRole('radio', { name: 'Inativos' }).click()
  await expect(row2).toContainText('Inativo')
  await page.getByRole('button', { name: 'Reativar Casa do Construtor' }).click()
  await expect(toast(page, '"Casa do Construtor" reativado.')).toBeVisible()
  await page.getByRole('radio', { name: 'Todos' }).click()

  // excluir: as contas continuam, sem vínculo
  await page.getByRole('button', { name: 'Excluir Casa do Construtor' }).click()
  await confirmDelete(page, 'Excluir cadastro')
  await expect(toast(page, 'Cadastro excluído.')).toBeVisible()
  await expect(row2).toHaveCount(0)
  const left = await api.from('accounts_payable').select('supplier,party_id').order('description')
  expect(left.data).toEqual([
    { supplier: 'Casa do Construtor Ltda', party_id: null },
    { supplier: 'Casa do Construtor Ltda', party_id: null },
  ])
})

test('colaborador e prestador de serviço', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  for (const [path, heading, btn, title, roleLabel, toastMsg, name, role] of [
    ['/cadastros/colaboradores', 'Colaboradores', 'Novo colaborador', 'Novo colaborador', 'Função', 'Colaborador cadastrado.', 'José da Silva', 'Pedreiro'],
    ['/cadastros/prestadores', 'Prestadores de Serviço', 'Novo prestador', 'Novo prestador de serviço', 'Especialidade', 'Prestador de serviço cadastrado.', 'Elétrica Rápida ME', 'Elétrica'],
  ] as const) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    await page.getByRole('button', { name: new RegExp(`^${btn}`) }).first().click()
    const d = dialog(page, title)
    await d.getByLabel('Nome').fill(name)
    await d.getByLabel(roleLabel).fill(role)
    await d.getByLabel('CPF / CNPJ').fill('12345678901')
    await expect(d.getByLabel('CPF / CNPJ')).toHaveValue('123.456.789-01')
    await d.getByLabel('Chave PIX').fill('jose@pix.com')
    await d.getByRole('button', { name: 'Cadastrar' }).click()
    await expect(toast(page, toastMsg)).toBeVisible()
    const row = page.locator('main table tbody tr', { hasText: name })
    await expect(row).toContainText(role)
    await expect(row).toContainText('PIX jose@pix.com')
  }
  const { data } = await api.from('parties').select('name,type,document').order('name')
  expect(data).toEqual([
    { name: 'Elétrica Rápida ME', type: 'prestador', document: '123.456.789-01' },
    { name: 'José da Silva', type: 'colaborador', document: '123.456.789-01' },
  ])
})

test('configurações: unidades, contas bancárias e centros de custo; cliente com obra/caixa/status/unidade', async ({ page, consoleGuard }) => {
  // nomes duplicados: o PostgREST responde 409 (unique) e a tela mostra a mensagem amigável
  consoleGuard.allow(/status of 409/)
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/cadastros/configuracoes')
  await expect(page.getByRole('heading', { name: 'Configurações', exact: true })).toBeVisible()
  // empresa nova: sem unidades → o seletor de unidade não aparece nas telas da empresa
  await expect(page.getByText('Nenhuma unidade cadastrada')).toBeVisible()

  // ---------- unidades ----------
  for (const [nome, desc] of [['Engenharia', 'Projetos'], ['Arquitetura', 'Obras']]) {
    await page.getByRole('button', { name: 'Nova unidade' }).click()
    const d = dialog(page, 'Nova unidade de negócio')
    await d.getByLabel('Nome').fill(nome)
    await d.getByLabel('Descrição').fill(desc)
    await d.getByRole('button', { name: 'Criar unidade' }).click()
    await expect(toast(page, 'Unidade criada.').last()).toBeVisible()
    await expect(d).toBeHidden()
  }
  await page.getByRole('button', { name: 'Nova unidade' }).click()
  let d = dialog(page, 'Nova unidade de negócio')
  await d.getByLabel('Nome').fill('Engenharia')
  await d.getByRole('button', { name: 'Criar unidade' }).click()
  await expect(toast(page, 'Já existe uma unidade com esse nome.')).toBeVisible()
  await d.getByRole('button', { name: 'Cancelar' }).click()
  await page.getByRole('button', { name: 'Editar Arquitetura' }).click()
  d = dialog(page, 'Editar unidade de negócio')
  await d.getByLabel('Nome').fill('J1 Arquitetura')
  await d.getByRole('button', { name: 'Salvar alterações' }).click()
  await expect(toast(page, 'Unidade atualizada.')).toBeVisible()
  await page.getByRole('button', { name: 'Nova unidade' }).click()
  d = dialog(page, 'Nova unidade de negócio')
  await d.getByLabel('Nome').fill('Temporária')
  await d.getByRole('button', { name: 'Criar unidade' }).click()
  await expect(toast(page, 'Unidade criada.').last()).toBeVisible()
  await page.getByRole('button', { name: 'Inativar Temporária' }).click()
  await expect(toast(page, 'Unidade inativada.')).toBeVisible()
  await page.getByRole('button', { name: 'Excluir Temporária' }).click()
  await confirmDelete(page, 'Excluir unidade')
  await expect(toast(page, 'Unidade excluída.')).toBeVisible()
  expect((await api.from('business_units').select('name').order('name')).data).toEqual([{ name: 'Engenharia' }, { name: 'J1 Arquitetura' }])
  // agora o seletor aparece no Dashboard (+ "Sem unidade": as contas criadas antes das unidades ficaram sem unidade)
  await page.goto('/empresa')
  const semUnidade = await Promise.all(
    ['accounts_payable', 'accounts_receivable', 'cash_transactions'].map(async (t) =>
      (await api.from(t).select('id').is('business_unit_id', null)).data?.length ?? 0),
  )
  expect(semUnidade.reduce((a, b) => a + b, 0)).toBeGreaterThan(0)
  await expect(page.getByRole('radiogroup', { name: 'Unidade de negócio' }).getByRole('radio')).toHaveText([
    'Todas',
    'Engenharia',
    'J1 Arquitetura',
    'Sem unidade',
  ])

  // ---------- contas bancárias ----------
  await page.goto('/cadastros/bancos')
  await expect(page.getByText('Nenhuma conta bancária')).toBeVisible()
  await page.getByRole('button', { name: 'Nova conta' }).click()
  d = dialog(page, 'Nova conta bancária')
  await d.getByLabel('Nome da conta').fill('Caixa PJ')
  await d.getByLabel('Banco').fill('Caixa Econômica')
  await d.getByLabel('Agência').fill('1234')
  await d.getByLabel('Conta', { exact: true }).fill('9876-5')
  await d.getByLabel('Chave PIX').fill('financeiro@empresa.com')
  await d.getByRole('combobox', { name: /Unidade de negócio/ }).selectOption({ label: 'Engenharia' })
  await d.getByLabel('Saldo inicial', { exact: true }).fill('2.500,50')
  await d.getByRole('button', { name: 'Cadastrar conta' }).click()
  await expect(toast(page, 'Conta cadastrada.')).toBeVisible()
  const bankRow = page.getByRole('table', { name: 'Contas bancárias' }).locator('tbody tr', { hasText: 'Caixa PJ' })
  await expect(bankRow).toContainText('Caixa Econômica')
  await expect(bankRow).toContainText('financeiro@empresa.com')
  await expect(bankRow).toContainText('Engenharia')
  await expect(bankRow).toContainText('R$ 2.500,50')
  await page.getByRole('button', { name: 'Editar Caixa PJ' }).click()
  d = dialog(page, 'Editar conta bancária')
  await d.getByLabel('Saldo inicial', { exact: true }).fill('3.000,00')
  await d.getByRole('button', { name: 'Salvar alterações' }).click()
  await expect(toast(page, 'Conta atualizada.')).toBeVisible()
  await expect(bankRow).toContainText('R$ 3.000,00')
  expect((await api.from('bank_accounts').select('initial_balance,initial_balance_date').single()).data).toEqual({ initial_balance: 3000, initial_balance_date: todayBR() })

  // ---------- centros de custo ----------
  await page.goto('/cadastros/configuracoes?aba=centros')
  const emp = page.getByRole('table', { name: 'Centros de custo da empresa' })
  await expect(emp.locator('tbody tr')).toHaveText([/Administrativo/, /Comercial/])
  await page.getByRole('button', { name: 'Novo centro de custo' }).click()
  d = dialog(page, 'Novo centro de custo')
  await d.getByLabel('Nome').fill('Marketing')
  await d.getByRole('button', { name: 'Criar' }).click()
  await expect(toast(page, 'Centro de custo criado.')).toBeVisible()
  await expect(emp.locator('tbody tr', { hasText: 'Marketing' })).toBeVisible()
  await page.getByRole('button', { name: 'Novo centro de custo' }).click()
  d = dialog(page, 'Novo centro de custo')
  await d.getByLabel('Nome').fill('Marketing')
  await d.getByRole('button', { name: 'Criar' }).click()
  await expect(toast(page, 'Já existe um centro de custo com esse nome.')).toBeVisible()
  await d.getByRole('button', { name: 'Cancelar' }).click()
  await page.getByRole('button', { name: 'Excluir Marketing' }).click()
  await confirmDelete(page, 'Excluir centro de custo')
  await expect(toast(page, 'Centro de custo excluído.')).toBeVisible()

  // ---------- cliente: tipo Obra (J1 Engenharia + Caixa da Obra) ou Projeto (J1 Arquitetura, sem caixa) ----------
  await page.goto('/cadastros/clientes')
  await page.getByRole('button', { name: 'Novo cliente' }).first().click()
  d = dialog(page, 'Novo cliente')
  const tipo = d.getByRole('radiogroup', { name: 'Tipo' })
  await expect(tipo.getByRole('radio', { name: 'Obra' })).toHaveAttribute('aria-checked', 'true')
  const unitSel = d.getByRole('combobox', { name: /Unidade de negócio/ })
  await expect(unitSel.locator('option:checked')).toHaveText('Engenharia')
  await expect(unitSel).toBeDisabled()
  await expect(d.getByTestId('tipo-hint')).toHaveText('Obra vai para Engenharia e entra direto na Caixa da Obra.')
  await d.getByLabel('Nome do cliente').fill('Residência Silva')
  await d.getByLabel('Obra', { exact: true }).fill('Itaipu')
  await d.getByLabel('Caixa Nº').fill('007')
  await d.getByRole('combobox', { name: /Status da obra/ }).selectOption({ label: 'Em andamento' })
  await d.getByLabel('Início').fill('2026-03-02')
  await d.getByLabel('CPF / CNPJ').fill('98765432100')
  await expect(d.getByLabel('CPF / CNPJ')).toHaveValue('987.654.321-00')
  await d.getByRole('button', { name: 'Cadastrar cliente' }).click()
  await expect(toast(page, 'Cliente de obra cadastrado e incluído na Caixa da Obra.')).toBeVisible()
  const crow = page.getByRole('table', { name: 'Clientes' }).locator('tbody tr', { hasText: 'Residência Silva' })
  const cells = await rowCells(crow)
  expect(cells.slice(1, 7)).toEqual(['Obra', 'Itaipu', '007', br('2026-03-02'), 'Em andamento', 'Engenharia'])

  // projeto: vai para J1 Arquitetura, sem Caixa Nº e fora da Caixa da Obra
  await page.getByRole('button', { name: 'Novo cliente' }).first().click()
  d = dialog(page, 'Novo cliente')
  await d.getByRole('radiogroup', { name: 'Tipo' }).getByRole('radio', { name: 'Projeto' }).click()
  await expect(d.getByLabel('Caixa Nº')).toHaveCount(0)
  await expect(d.getByRole('combobox', { name: /Unidade de negócio/ }).locator('option:checked')).toHaveText('J1 Arquitetura')
  await expect(d.getByTestId('tipo-hint')).toHaveText('Projeto vai para J1 Arquitetura e não tem caixa.')
  await d.getByLabel('Nome do cliente').fill('Apartamento Souza')
  await d.getByLabel('Projeto', { exact: true }).fill('Interiores Icaraí')
  await d.getByRole('button', { name: 'Cadastrar cliente' }).click()
  await expect(toast(page, 'Cliente de projeto cadastrado.')).toBeVisible()
  const prow = page.getByRole('table', { name: 'Clientes' }).locator('tbody tr', { hasText: 'Apartamento Souza' })
  expect((await rowCells(prow)).slice(1, 3)).toEqual(['Projeto', 'Interiores Icaraí'])
  await expect(prow.getByRole('link', { name: /Caixa de/ })).toHaveCount(0)
  const { data: proj } = await api.from('clients').select('kind,cash_number,business_units(name)').eq('name', 'Apartamento Souza').single()
  expect(proj).toEqual({ kind: 'projeto', cash_number: null, business_units: { name: 'J1 Arquitetura' } })
  await page.getByLabel('Filtrar por tipo').selectOption('projeto')
  await expect(page.getByRole('table', { name: 'Clientes' }).locator('tbody tr')).toHaveCount(1)
  await page.getByLabel('Filtrar por tipo').selectOption('')

  // o centro de custo da obra foi criado automaticamente
  await page.goto('/cadastros/configuracoes?aba=centros')
  await expect(page.getByRole('table', { name: 'Centros de custo de obras' })).toContainText('Obra – Itaipu')
  // e aparece em /cliente, no grupo "Em andamento"
  await page.goto('/cliente')
  await expect(page.getByRole('region', { name: 'Em andamento' })).toContainText('Residência Silva')
  await expect(page.getByText('Apartamento Souza')).toHaveCount(0)
})
