import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  loginAs,
  logout,
  dialog,
  toast,
  rowCells,
  adminClient,
  createCompany,
  signedClient,
  categoryId,
  expectNoHorizontalOverflow,
  markDailySummarySeen,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  DEMO_EMAIL,
  DEMO_PASSWORD,
  DEMO_COMPANY_ID,
  type TestCompany,
} from './fixtures'

/**
 * Visão do ADMIN: o admin não tem empresa no perfil, mas pode visualizar e operar
 * qualquer empresa escolhida no seletor "Visualizando: <empresa>" do topo.
 */
const DEMO_NAME = 'J1 Construções Demo'
const CLIENTE_DEMO = '00000000-0000-4000-8000-0000000c1e01' // Residencial Jardins (seed)
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/screenshots')

const PAGES: [string, string][] = [
  ['/empresa', 'Visão geral'],
  ['/empresa/contas-pagar', 'Contas a Pagar'],
  ['/empresa/dre', 'DRE'],
  ['/empresa/fluxo-caixa', 'Fluxo de Caixa'],
  ['/cliente', 'Clientes'],
  [`/cliente/${CLIENTE_DEMO}/caixa`, 'Caixa da Obra'],
]

test.describe.configure({ mode: 'serial' })

let X: TestCompany
let inactive: TestCompany

test.beforeAll(async () => {
  X = await createCompany('Construtora Horizonte')
  inactive = await createCompany('Construtora Vale Antigo')
  const admin = await adminClient()
  const off = await admin.functions.invoke('admin-users', {
    body: { action: 'set_company_active', company_id: inactive.companyId, active: false },
  })
  expect(off.error).toBeNull()

  const { client } = await signedClient(X.email, X.password)
  const mat = await categoryId(client, 'Materiais')
  const p = await client
    .from('accounts_payable')
    .insert({ description: 'Conta exclusiva Horizonte', amount: 4321, due_date: '2025-02-10', category_id: mat })
  expect(p.error).toBeNull()
  const c = await client.from('clients').insert({ name: 'Obra exclusiva Horizonte' })
  expect(c.error).toBeNull()
})

async function settle(page: Page, heading: string) {
  await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.animate-pulse, [aria-busy="true"]')).toHaveCount(0)
  await page.waitForTimeout(700)
}

async function mainText(page: Page) {
  return (await page.locator('main').innerText()).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

function switcher(page: Page) {
  return page.getByRole('button', { name: /Empresa visualizada/ })
}

async function selectCompany(page: Page, name: string) {
  await switcher(page).click()
  await page.getByRole('listbox', { name: 'Empresas' }).getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(page.getByTestId('active-company-name').first()).toHaveText(name)
}

test('admin vê os mesmos valores que o usuário da empresa (Visão geral, Contas, DRE, Fluxo, Clientes, Caixa)', async ({
  page,
}) => {
  const asDemo: string[] = []
  await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
  // usuário comum não vê o seletor
  await expect(switcher(page)).toHaveCount(0)
  for (const [url, heading] of PAGES) {
    await page.goto(url)
    await settle(page, heading)
    asDemo.push(await mainText(page))
  }
  expect(asDemo[0]).toMatch(/R\$ [1-9]/) // a visão geral do seed tem valores
  await logout(page)

  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
  // admin agora também tem as abas Empresa e Caixa da Obra
  const tabs = page.getByRole('navigation', { name: 'Seções' })
  await expect(tabs.getByRole('link', { name: 'Empresa' })).toBeVisible()
  await expect(tabs.getByRole('link', { name: 'Caixa da Obra', exact: true })).toBeVisible()
  await expect(tabs.getByRole('link', { name: 'Admin' })).toBeVisible()
  await selectCompany(page, DEMO_NAME)

  for (const [i, [url, heading]] of PAGES.entries()) {
    await page.goto(url) // recarrega: a escolha fica no localStorage
    await settle(page, heading)
    await expect(page.getByTestId('active-company-name').first()).toHaveText(DEMO_NAME)
    expect(await mainText(page), `conteúdo de ${url}`).toBe(asDemo[i])
  }
})

test('trocar de empresa mostra só os dados dela (sem misturar)', async ({ page }) => {
  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
  await page.getByRole('link', { name: 'Empresa', exact: true }).click()
  await selectCompany(page, DEMO_NAME)

  await page.goto('/cliente')
  await settle(page, 'Clientes')
  await expect(page.getByText('Residencial Jardins').first()).toBeVisible()
  await expect(page.getByText('Obra exclusiva Horizonte')).toHaveCount(0)

  // troca no próprio topo, sem recarregar
  await selectCompany(page, X.name)
  await expect(page.getByText('Obra exclusiva Horizonte')).toBeVisible()
  await expect(page.getByText('Residencial Jardins')).toHaveCount(0)

  await page.goto('/empresa/contas-pagar?inicio=2020-01&fim=2030-12')
  await settle(page, 'Contas a Pagar')
  const rows = page.locator('tbody tr')
  await expect(rows).toHaveCount(1)
  expect((await rowCells(rows.first()))[1]).toBe('Conta exclusiva Horizonte')

  await page.goto('/empresa')
  await settle(page, 'Visão geral')
  const horizonte = await mainText(page)

  // e volta para a demo
  await selectCompany(page, DEMO_NAME)
  await settle(page, 'Visão geral')
  await expect.poll(() => mainText(page)).not.toBe(horizonte)
  await page.goto('/empresa/contas-pagar?inicio=2020-01&fim=2030-12')
  await settle(page, 'Contas a Pagar')
  await expect(page.getByText('Conta exclusiva Horizonte')).toHaveCount(0)
  expect(await page.locator('tbody tr').count()).toBeGreaterThan(1)

  // busca no seletor e empresas inativas marcadas
  await switcher(page).click()
  await page.getByRole('textbox', { name: 'Buscar empresa' }).fill('vale antigo')
  const opts = page.getByRole('listbox', { name: 'Empresas' }).getByRole('option')
  await expect(opts).toHaveCount(1)
  await expect(opts.first()).toContainText('Construtora Vale Antigo')
  await expect(opts.first()).toContainText('Inativa')
  await page.keyboard.press('Escape')
})

test('admin cria conta a pagar e lançamento de caixa numa empresa; o usuário dela vê', async ({ page }) => {
  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
  // botão "Ver financeiro" na tela Admin seleciona a empresa e abre /empresa
  await page.getByRole('textbox', { name: 'Buscar empresa ou usuário' }).fill(X.name)
  await page.getByRole('button', { name: `Ver financeiro de ${X.name}` }).click()
  await expect(page).toHaveURL(/\/empresa$/)
  await expect(page.getByTestId('active-company-name').first()).toHaveText(X.name)

  await page.goto('/empresa/contas-pagar?inicio=2025-01&fim=2025-12')
  await settle(page, 'Contas a Pagar')
  await page.getByRole('button', { name: 'Nova conta a pagar' }).first().click()
  let d = dialog(page, 'Nova conta a pagar')
  await d.getByLabel(/^Descrição/).fill('Cimento lançado pelo admin')
  await d.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Materiais' })
  await d.getByLabel(/^Valor/).fill('123456')
  await d.getByLabel(/^Competência/).fill('2025-04-01')
  await d.getByLabel(/^Vencimento/).fill('2025-04-15')
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, 'Lançamento criado.')).toBeVisible()
  await expect(page.getByRole('row', { name: /Cimento lançado pelo admin/ })).toContainText('R$ 1.234,56')

  await page.goto('/empresa/fluxo-caixa?inicio=2025-04&fim=2025-04')
  await settle(page, 'Fluxo de Caixa')
  await page.getByRole('button', { name: 'Novo lançamento' }).click()
  d = dialog(page, 'Novo lançamento avulso')
  await d.getByRole('button', { name: 'Entrada' }).click()
  await d.getByLabel(/^Descrição/).fill('Aporte lançado pelo admin')
  await d.getByLabel(/^Data/).fill('2025-04-20')
  await d.getByLabel(/^Valor/).fill('50000')
  await d.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Vendas' })
  await d.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, 'Lançamento criado.')).toBeVisible()
  const avulsos = page.getByRole('table', { name: 'Lançamentos avulsos' })
  await expect(avulsos.getByRole('row', { name: /Aporte lançado pelo admin/ })).toContainText('+R$ 500,00')

  // gravados com o company_id da empresa selecionada (e não na demo)
  const { client } = await signedClient(X.email, X.password)
  const ap = await client.from('accounts_payable').select('company_id, amount, created_by').eq('description', 'Cimento lançado pelo admin')
  expect(ap.error).toBeNull()
  expect(ap.data).toHaveLength(1)
  expect(ap.data![0].company_id).toBe(X.companyId)
  expect(Number(ap.data![0].amount)).toBe(1234.56)
  const tx = await client.from('cash_transactions').select('company_id, amount').eq('description', 'Aporte lançado pelo admin')
  expect(tx.data).toEqual([{ company_id: X.companyId, amount: 500 }])
  const { client: demo } = await signedClient(DEMO_EMAIL, DEMO_PASSWORD)
  const leak = await demo.from('accounts_payable').select('id').eq('description', 'Cimento lançado pelo admin')
  expect(leak.data).toEqual([])
  await logout(page)

  // o usuário da empresa vê o que o admin lançou
  await loginAs(page, X.email, X.password, /\/empresa/)
  await page.goto('/empresa/contas-pagar?inicio=2025-01&fim=2025-12')
  await settle(page, 'Contas a Pagar')
  await expect(page.getByRole('row', { name: /Cimento lançado pelo admin/ })).toContainText('R$ 1.234,56')
  await page.goto('/empresa/fluxo-caixa?inicio=2025-04&fim=2025-04')
  await settle(page, 'Fluxo de Caixa')
  await expect(
    page.getByRole('table', { name: 'Lançamentos avulsos' }).getByRole('row', { name: /Aporte lançado pelo admin/ }),
  ).toContainText('+R$ 500,00')
})

test('admin cadastra cliente na empresa ativa (sem escolher empresa no modal)', async ({ page }) => {
  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
  await page.goto('/cliente')
  await selectCompany(page, X.name)
  await settle(page, 'Clientes')
  await page.getByRole('button', { name: 'Novo cliente' }).first().click()
  const d = dialog(page, 'Novo cliente')
  await expect(d.getByLabel('Empresa')).toHaveCount(0)
  await d.getByLabel(/^Nome do cliente/).fill('Obra do admin')
  await d.getByRole('button', { name: 'Cadastrar cliente' }).click()
  await expect(toast(page, 'Cliente de obra cadastrado e incluído na Caixa da Obra.')).toBeVisible()
  const { client } = await signedClient(X.email, X.password)
  const c = await client.from('clients').select('company_id').eq('name', 'Obra do admin')
  expect(c.data).toEqual([{ company_id: X.companyId }])
})

test('seletor de empresa no menu mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
  await page.getByRole('button', { name: 'Abrir menu' }).click()
  const drawer = dialog(page, 'Menu de navegação')
  await drawer.getByRole('button', { name: /Empresa visualizada/ }).click()
  await drawer.getByRole('option', { name: new RegExp(`^${DEMO_NAME}`) }).click()
  await expect(drawer.getByTestId('active-company-name')).toHaveText(DEMO_NAME)
  await drawer.locator('a[href="/cliente"]').click()
  await settle(page, 'Clientes')
  await expect(page.getByText('Residencial Jardins').first()).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

test('screenshot do seletor de empresa (docs)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
  await markDailySummarySeen(ctx)
  const page = await ctx.newPage()
  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
  await page.evaluate((id) => localStorage.setItem('prumo.adminCompanyId', id), DEMO_COMPANY_ID)
  await page.goto('/empresa')
  await settle(page, 'Visão geral')
  await switcher(page).click()
  await page.getByRole('textbox', { name: 'Buscar empresa' }).fill('constru')
  await expect(page.getByRole('option', { name: /Construtora Horizonte/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /Construtora Vale Antigo/ })).toContainText('Inativa')
  await page.waitForTimeout(400)
  mkdirSync(OUT, { recursive: true })
  await page.screenshot({ path: path.join(OUT, '15-admin-seletor-empresa.png') })
  await ctx.close()
})
