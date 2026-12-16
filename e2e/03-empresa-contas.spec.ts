import { test, expect, loginAs, dialog, toast, rowCells, createCompany, signedClient, categoryId, type TestCompany } from './fixtures'
import type { Page } from '@playwright/test'

const pad = (n: number) => String(n).padStart(2, '0')
// "hoje" no fuso do navegador (America/Sao_Paulo, ver playwright.config.ts)
function isoOffset(days: number) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}
const br = (iso: string) => iso.split('-').reverse().join('/')
const TODAY = isoOffset(0)
const ALL = 'inicio=2020-01&fim=2030-12'

let co: TestCompany

test.beforeAll(async () => {
  co = await createCompany()
})

async function open(page: Page, path: string) {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(path)
}

for (const kind of ['pagar', 'receber'] as const) {
  const cfg =
    kind === 'pagar'
      ? {
          path: '/empresa/contas-pagar',
          newLabel: 'Nova conta a pagar',
          party: 'Fornecedor',
          category: 'Materiais',
          verb: 'Pagar',
          settleTitle: 'Baixar pagamento',
          settledAmountLabel: 'Valor pago',
          settledStatus: 'Pago',
          settledToast: 'Pagamento registrado.',
          undo: 'Estornar pagamento',
          undoToast: 'Pagamento estornado.',
          empty: 'Nenhuma conta a pagar neste período',
          entity: 'Excluir conta a pagar',
        }
      : {
          path: '/empresa/contas-receber',
          newLabel: 'Nova conta a receber',
          party: 'Cliente',
          category: 'Serviços',
          verb: 'Receber',
          settleTitle: 'Registrar recebimento',
          settledAmountLabel: 'Valor recebido',
          settledStatus: 'Recebido',
          settledToast: 'Recebimento registrado.',
          undo: 'Estornar recebimento',
          undoToast: 'Recebimento estornado.',
          empty: 'Nenhuma conta a receber neste período',
          entity: 'Excluir conta a receber',
        }

  test(`conta a ${kind}: criar, editar, baixar, estornar e excluir`, async ({ page }) => {
    const desc = `Conta ${kind} E2E`
    const due = isoOffset(10)
    await open(page, `${cfg.path}?${ALL}`)
    await expect(page.getByText(cfg.empty)).toBeVisible()

    // validação
    await page.getByRole('button', { name: cfg.newLabel }).first().click()
    let d = dialog(page, cfg.newLabel)
    await d.getByRole('button', { name: 'Cadastrar' }).click()
    await expect(d.getByText('Informe a descrição.')).toBeVisible()
    await expect(d.getByText('O valor deve ser maior que zero.')).toBeVisible()
    await expect(d.getByText('Informe a data de vencimento.')).toBeVisible()

    // criar
    await d.getByLabel(/^Descrição/).fill(desc)
    await d.getByLabel(new RegExp(`^${cfg.party}$`)).fill('Parceiro XPTO')
    await d.getByLabel('Categoria', { exact: true }).selectOption({ label: cfg.category })
    await d.getByLabel(/^Valor/).fill('150000')
    await expect(d.getByLabel(/^Valor/)).toHaveValue('1.500,00')
    await d.getByLabel(/^Competência/).fill(TODAY)
    await d.getByLabel(/^Vencimento/).fill(due)
    await d.getByRole('button', { name: 'Cadastrar' }).click()
    await expect(toast(page, 'Lançamento criado.')).toBeVisible()
    await expect(d).toBeHidden()

    const row = page.getByRole('row', { name: new RegExp(desc) })
    expect(await rowCells(row)).toEqual([`${br(due)} Comp. ${br(TODAY)}`, desc, 'Parceiro XPTO', ...(kind === 'pagar' ? ['—'] : []), cfg.category, 'R$ 1.500,00', 'Pendente', cfg.verb])

    // editar
    await row.getByRole('button', { name: 'Editar' }).click()
    d = dialog(page, new RegExp(`Editar conta a ${kind}`))
    await expect(d.getByLabel(/^Descrição/)).toHaveValue(desc)
    await d.getByLabel(/^Valor/).fill('175000')
    await d.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Lançamento atualizado.')).toBeVisible()
    await expect(row).toContainText('R$ 1.750,00')

    // baixar com desconto
    await row.getByRole('button', { name: `${cfg.verb}: ${desc}` }).click()
    d = dialog(page, cfg.settleTitle)
    await expect(d.getByLabel(new RegExp(cfg.settledAmountLabel))).toHaveValue('1.750,00')
    await d.getByLabel(new RegExp(cfg.settledAmountLabel)).fill('170000')
    await expect(d.getByText('Desconto de R$ 50,00')).toBeVisible()
    await d.getByLabel('Forma de pagamento').selectOption('Pix')
    await d.getByRole('button', { name: 'Confirmar' }).click()
    await expect(toast(page, cfg.settledToast)).toBeVisible()
    await expect(row).toContainText(cfg.settledStatus)
    await expect(row).toContainText(`${cfg.settledStatus} em ${br(TODAY)} · Pix`)
    await expect(row).toContainText(`${cfg.settledStatus}: R$ 1.700,00`)
    await expect(page.locator('tfoot')).toContainText(`${cfg.settledStatus}: R$ 1.700,00`)

    // estornar
    await row.getByRole('button', { name: cfg.undo }).click()
    await dialog(page, cfg.undo).getByRole('button', { name: 'Estornar' }).click()
    await expect(toast(page, cfg.undoToast)).toBeVisible()
    await expect(row).toContainText('Pendente')
    await expect(row).not.toContainText(`${cfg.settledStatus}: R$`)

    // excluir
    await row.getByRole('button', { name: 'Excluir' }).click()
    await dialog(page, cfg.entity).getByRole('button', { name: 'Excluir' }).click()
    await expect(toast(page, 'Lançamento excluído.')).toBeVisible()
    await expect(page.getByText(cfg.empty)).toBeVisible()
  })
}

test('filtros de contas a pagar e atalho ?status=vencido', async ({ page }) => {
  const { client } = await signedClient(co.email, co.password)
  const mat = await categoryId(client, 'Materiais')
  const alu = await categoryId(client, 'Aluguel')
  const ins = await client.from('accounts_payable').insert([
    { description: 'Filtro vencida', supplier: 'Loja A', category_id: mat, amount: 100, competence_date: isoOffset(-40), due_date: isoOffset(-40) },
    { description: 'Filtro pendente', supplier: 'Loja B', category_id: alu, amount: 200, competence_date: TODAY, due_date: isoOffset(5) },
    { description: 'Filtro paga', supplier: 'Loja C', category_id: mat, amount: 300, competence_date: isoOffset(-3), due_date: isoOffset(-3), paid_date: isoOffset(-3) },
  ])
  expect(ins.error).toBeNull()

  // atalho vindo do dashboard: sem período explícito => todo o histórico
  await open(page, '/empresa/contas-pagar?status=vencido')
  await expect(page.getByLabel('Filtrar por status')).toHaveValue('vencido')
  await expect(page.getByRole('row', { name: /Filtro vencida/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Filtro pendente|Filtro paga/ })).toHaveCount(0)
  await expect(page.getByRole('row', { name: /Filtro vencida/ })).toContainText('Vencido')

  await page.getByLabel('Filtrar por status').selectOption('liquidado')
  await expect(page).toHaveURL(/status=pago/)
  await expect(page.getByRole('row', { name: /Filtro paga/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Filtro vencida/ })).toHaveCount(0)

  await page.getByLabel('Filtrar por status').selectOption('aberto')
  await expect(page.getByRole('row', { name: /Filtro (vencida|pendente)/ })).toHaveCount(2)

  await page.getByLabel('Filtrar por status').selectOption('')
  await page.getByLabel('Filtrar por categoria').selectOption({ label: 'Aluguel' })
  await expect(page.getByRole('row', { name: /Filtro / })).toHaveCount(1)
  await expect(page.getByRole('row', { name: /Filtro pendente/ })).toBeVisible()

  await page.getByRole('button', { name: 'Limpar' }).click()
  await page.getByRole('textbox', { name: 'Buscar' }).fill('loja c')
  await expect(page.getByRole('row', { name: /Filtro / })).toHaveCount(1)
  await expect(page.getByRole('row', { name: /Filtro paga/ })).toBeVisible()
  await page.getByRole('textbox', { name: 'Buscar' }).fill('nada-disso')
  await expect(page.getByText('Nenhum lançamento corresponde aos filtros.')).toBeVisible()

  // Visão geral: card "Vencidos a pagar" reflete a conta vencida e leva ao filtro
  await page.goto('/empresa')
  const venc = page.getByRole('link', { name: /Vencidos a pagar/ })
  await expect(venc).toContainText('R$ 100,00')
  await expect(venc).toContainText('1 conta')
  await venc.click()
  await expect(page).toHaveURL(/\/empresa\/contas-pagar\?status=vencido/)
  await expect(page.getByRole('row', { name: /Filtro vencida/ })).toBeVisible()
})
