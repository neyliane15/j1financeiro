import { test, expect, loginAs, dialog, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'

/**
 * Cadastro próprio de Bancos (Cadastros → Bancos) e atalhos na Conciliação.
 */
test('Cadastros → Bancos: página própria, atalhos na Conciliação e redirecionamento da aba antiga', async ({ page }) => {
  await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)

  // Sub-aba "Bancos" em Cadastros lista as contas do seed
  await page.goto('/cadastros/clientes')
  await page.getByRole('link', { name: 'Bancos', exact: true }).first().click()
  await expect(page).toHaveURL(/\/cadastros\/bancos$/)
  await expect(page.getByRole('heading', { name: 'Bancos', exact: true })).toBeVisible()
  await expect(page.getByText('Itaú PJ').first()).toBeVisible()
  await expect(page.getByText('Inter PJ').first()).toBeVisible()

  // Configurações não tem mais a aba de contas; o link antigo redireciona
  await page.goto('/cadastros/configuracoes?aba=bancos')
  await expect(page).toHaveURL(/\/cadastros\/bancos$/)
  await page.goto('/cadastros/configuracoes')
  await expect(page.getByRole('radio', { name: 'Contas bancárias' })).toHaveCount(0)

  // Conciliação: "Gerenciar bancos" leva ao cadastro
  await page.goto('/empresa/conciliacao')
  await page.getByRole('link', { name: 'Gerenciar bancos' }).click()
  await expect(page).toHaveURL(/\/cadastros\/bancos$/)

  // Conciliação: "Nova conta bancária" abre o cadastro ali mesmo, com sugestões de bancos
  await page.goto('/empresa/conciliacao')
  await page.getByRole('button', { name: 'Nova conta bancária' }).click()
  const d = dialog(page, 'Nova conta bancária')
  await expect(d).toBeVisible()
  await expect(d.locator('datalist#prumo-bancos-br option[value="341 – Itaú Unibanco"]')).toHaveCount(1)
  await d.getByLabel('Nome da conta').fill('Sicoob Obras')
  await d.getByLabel('Banco').fill('756 – Sicoob')
  await d.getByLabel('Saldo inicial', { exact: true }).fill('1.000,00')
  await d.getByRole('button', { name: 'Cadastrar conta' }).click()
  await expect(d).toBeHidden()
  await expect(page.getByRole('list', { name: 'Contas bancárias' }).getByText('Sicoob Obras')).toBeVisible()
})
