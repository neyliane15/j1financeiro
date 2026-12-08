import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import { test, expect, loginAs, expectNoHorizontalOverflow, dialog, ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'
import type { Page } from '@playwright/test'

/** Páginas com os dados do seed (empresa "J1 Construções Demo"). */
const CLIENTE = '00000000-0000-4000-8000-0000000c1e01' // Residencial Jardins
const EMPRESA_PAGES: [string, string, string][] = [
  ['02-visao-geral', '/empresa', 'Visão geral'],
  ['03-contas-a-pagar', '/empresa/contas-pagar', 'Contas a Pagar'],
  ['04-contas-a-receber', '/empresa/contas-receber', 'Contas a Receber'],
  ['05-fluxo-de-caixa', '/empresa/fluxo-caixa', 'Fluxo de Caixa'],
  ['06-dre', '/empresa/dre', 'DRE'],
  ['07-dre-x-caixa', '/empresa/comparativo', 'DRE x Fluxo de Caixa'],
  ['08-clientes', '/cliente', 'Clientes'],
  ['09-caixa-do-cliente', `/cliente/${CLIENTE}/caixa`, 'Caixa do Cliente'],
  ['10-orcamento', `/cliente/${CLIENTE}/orcamento`, 'Orçamento'],
]
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/screenshots')

async function settle(page: Page, heading: string) {
  await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeAttached()
  await page.waitForLoadState('networkidle')
  // skeletons/spinners sumiram e animações dos gráficos terminaram
  await expect(page.locator('.animate-pulse, [aria-busy="true"]')).toHaveCount(0)
  await page.waitForTimeout(900)
}

test.describe('Layout mobile (390px) sem overflow horizontal', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })

  test('login', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })

  test('páginas da empresa e do cliente', async ({ page }) => {
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    for (const [name, url, heading] of EMPRESA_PAGES) {
      await page.goto(url)
      await settle(page, heading)
      await expectNoHorizontalOverflow(page)
      if (['02-visao-geral', '09-caixa-do-cliente', '10-orcamento'].includes(name)) {
        mkdirSync(OUT, { recursive: true })
        await page.screenshot({ path: path.join(OUT, `mobile-${name}.png`), fullPage: true })
      }
    }
    // menu mobile (drawer)
    await page.getByRole('button', { name: 'Abrir menu' }).click()
    const drawer = dialog(page, 'Menu de navegação')
    await expect(drawer).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await drawer.getByRole('link', { name: 'DRE x Caixa' }).click()
    await expect(page).toHaveURL(/\/empresa\/comparativo/)
    await expect(drawer).toBeHidden()
  })

  test('admin', async ({ page }) => {
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
    await settle(page, 'Empresas & Usuários')
    await expectNoHorizontalOverflow(page)
  })
})

test.describe('Screenshots desktop 1440x900 @2x', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  test.beforeAll(() => mkdirSync(OUT, { recursive: true }))

  test('login', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(OUT, '01-login.png') })
  })

  test('empresa e cliente', async ({ page }) => {
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    for (const [name, url, heading] of EMPRESA_PAGES) {
      await page.goto(url)
      await settle(page, heading)
      await expectNoHorizontalOverflow(page)
      // variações percentuais absurdas (> 900%, inclusive "> 999%") não devem aparecer (base anterior ~0)
      const trends = await page.locator('span.tabular-nums:has(svg)').allInnerTexts()
      const pcts = trends.map((t) => /([\d.]+)(?:,\d+)?\s*%/.exec(t)).filter(Boolean).map((m) => Number(m![1].replace(/\./g, '')))
      expect(trends.filter((t) => /\d\.\d{3}|>\s*999/.test(t)), `badges em ${url}`).toEqual([])
      expect(pcts.filter((n) => n > 900), `badges > 900% em ${url}`).toEqual([])
      await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true })
    }
    // modais principais
    await page.goto('/empresa/contas-pagar')
    await settle(page, 'Contas a Pagar')
    await page.getByRole('button', { name: 'Nova conta a pagar' }).first().click()
    await expect(dialog(page, 'Nova conta a pagar')).toBeVisible()
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(OUT, '12-modal-nova-conta-a-pagar.png') })
    await page.keyboard.press('Escape')

    await page.goto(`/cliente/${CLIENTE}/orcamento`)
    await settle(page, 'Orçamento')
    await page.getByRole('button', { name: 'Novo item' }).first().click()
    await expect(dialog(page, 'Novo item do orçamento')).toBeVisible()
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(OUT, '13-modal-novo-item-orcamento.png') })
  })

  test('admin', async ({ page }) => {
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
    await settle(page, 'Empresas & Usuários')
    // expande a empresa demo para mostrar os usuários
    await page.locator('main button[aria-expanded]', { hasText: 'J1 Construções Demo' }).click()
    await expect(page.getByRole('cell', { name: DEMO_EMAIL })).toBeVisible()
    await page.screenshot({ path: path.join(OUT, '11-admin-empresas-usuarios.png'), fullPage: true })
    await page.getByRole('button', { name: 'Nova empresa' }).click()
    await expect(dialog(page, 'Nova empresa')).toBeVisible()
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(OUT, '14-modal-nova-empresa.png') })
  })
})
