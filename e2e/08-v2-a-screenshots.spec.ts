import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import writeXlsxFile from 'write-excel-file/node'
import type { Page } from '@playwright/test'
import { test, expect, loginAs, dialog, expectNoHorizontalOverflow, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'
import { CL_BRJ } from './v2-helpers'

/**
 * V2: screenshots desktop 1440x900 @2x (docs/screenshots/16..25) e layout 390px sem overflow
 * nas páginas novas. Roda antes dos specs V2 que alteram dados do seed.
 */
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/screenshots')
const CAIXA = `/cliente/${CL_BRJ}/caixa`

async function settle(page: Page, heading: string | RegExp) {
  await expect(page.getByRole('heading', { name: heading, exact: typeof heading === 'string' }).first()).toBeAttached()
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.animate-pulse, [aria-busy="true"]')).toHaveCount(0)
  await page.waitForTimeout(700)
}

const NEW_PAGES: [string, string][] = [
  ['/empresa/conciliacao', 'Conciliação bancária'],
  ['/cadastros/fornecedores', 'Fornecedores'],
  ['/cadastros/colaboradores', 'Colaboradores'],
  ['/cadastros/prestadores', 'Prestadores de Serviço'],
  ['/cadastros/clientes', 'Clientes'],
  ['/cadastros/configuracoes?aba=unidades', 'Configurações'],
  ['/cadastros/configuracoes?aba=bancos', 'Configurações'],
  ['/cadastros/configuracoes?aba=centros', 'Configurações'],
  ['/cliente/arquivo', 'Arquivo de obras'],
  [CAIXA, 'Caixa do Cliente'],
  ['/empresa/contas-pagar', 'Contas a Pagar'],
  ['/empresa', 'Visão geral'],
]

test.describe('V2 — layout 390px sem overflow horizontal', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })

  test('páginas novas da V2', async ({ page }) => {
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    for (const [url, heading] of NEW_PAGES) {
      await page.goto(url)
      await settle(page, heading)
      await expectNoHorizontalOverflow(page)
    }
    // aba "Custos J1 na obra" e modal de importação
    await page.goto(CAIXA)
    await settle(page, 'Caixa do Cliente')
    await page.getByRole('radio', { name: 'Custos J1 na obra' }).click()
    await page.waitForTimeout(400)
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: 'Importar planilha' }).first().click()
    await expect(dialog(page, 'Importar planilha')).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })
})

test.describe('V2 — screenshots desktop 1440x900 @2x', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  test.beforeAll(() => mkdirSync(OUT, { recursive: true }))
  const shot = (page: Page, name: string, fullPage = false) => page.screenshot({ path: path.join(OUT, name), fullPage })

  test('dashboard, conciliação, cadastros, caixinha, arquivo, contas a pagar', async ({ page }) => {
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    await settle(page, 'Visão geral')
    await expect(page.getByRole('region', { name: 'Atenção hoje' })).toBeVisible()
    await page.getByRole('button', { name: /^Notificações/ }).click()
    await expect(page.getByText('Alertas', { exact: true })).toBeVisible()
    await page.waitForTimeout(400)
    await shot(page, '16-dashboard-alertas.png')
    await page.keyboard.press('Escape')

    await page.goto('/empresa/conciliacao')
    await settle(page, 'Conciliação bancária')
    await shot(page, '18-conciliacao.png')

    await page.goto('/cadastros/fornecedores')
    await settle(page, 'Fornecedores')
    await shot(page, '19-cadastros-fornecedores.png')

    await page.goto('/cadastros/configuracoes?aba=bancos')
    await settle(page, 'Configurações')
    await shot(page, '20-configuracoes.png')

    await page.goto(CAIXA)
    await settle(page, 'Caixa do Cliente')
    await expect(page.getByRole('table', { name: 'Lançamentos do caixa' }).locator('tbody tr').first()).toBeVisible()
    await shot(page, '21-caixinha-planilha.png', true)

    await page.getByRole('radio', { name: 'Custos J1 na obra' }).click()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(600)
    await shot(page, '22-custos-j1-obra.png', true)

    await page.goto('/cliente/arquivo')
    await settle(page, 'Arquivo de obras')
    await shot(page, '23-arquivo-de-obras.png')

    // importar planilha: pré-visualização (sem confirmar)
    await page.goto(CAIXA)
    await settle(page, 'Caixa do Cliente')
    const money = (v: number) => ({ value: v, type: Number, format: '#,##0.00' })
    const xlsx = await writeXlsxFile([
      [{ value: 'RESUMO DE CAIXA DE OBRA', fontWeight: 'bold' }],
      ['CLIENTE:', 'BRJ PARTICIPAÇÕES'],
      ['OBRA:', 'CAMBOINHAS', null, 'CAIXA Nº:', '001'],
      [],
      ['DATA', 'FAVORECIDO', 'CATEGORIA', 'SUB-CATEGORIA', 'DESCRIÇÃO', 'PGTº', 'CRÉDITO', 'DÉBITO', 'SALDO'],
      ['02/12/2026', 'SILFERRO', 'MATERIAL', 'FERRO', 'VERGALHÃO 8MM', 'BOLETO', null, money(1890.4), null],
      ['03/12/2026', 'MARRUAN', 'MATERIAL', 'MADEIRA', 'PONTALETE', 'PIX', null, money(642), null],
      ['04/12/2026', 'JOSÉ CARLOS', 'MÃO DE OBRA', 'PEDREIRO', 'DIÁRIAS SEMANA', 'PIX', null, money(1200), null],
      ['05/12/2026', 'BRJ PARTICIPAÇÕES', 'CRÉDITO', 'CAIXA', 'APORTE', 'TED', money(10000), null, null],
    ]).toBuffer()
    await page.getByRole('button', { name: 'Importar planilha' }).first().click()
    const d = dialog(page, 'Importar planilha')
    await d.getByLabel('Arquivo da planilha').setInputFiles({
      name: 'caixa-camboinhas.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: xlsx,
    })
    await expect(d.getByRole('table', { name: 'Pré-visualização da importação' }).locator('tbody tr')).toHaveCount(4)
    await page.waitForTimeout(400)
    await shot(page, '24-importar-planilha.png')
    await d.getByRole('button', { name: 'Cancelar' }).click()
    await expect(d).toBeHidden()

    await page.goto('/empresa/contas-pagar')
    await settle(page, 'Contas a Pagar')
    await page.getByLabel('Filtrar por fornecedor').selectOption('SILFERRO')
    await page.waitForTimeout(600)
    await shot(page, '25-contas-a-pagar-fornecedor.png')
  })

  test.describe('resumo do dia', () => {
    test.use({ autoDismissDailySummary: false })
    test('17-resumo-do-dia', async ({ page }) => {
      await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
      await expect(dialog(page, 'Resumo do dia')).toBeVisible()
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(700)
      await shot(page, '17-resumo-do-dia.png')
    })
  })
})
