import { test, expect, login, loginAs, dialog, toast, uniq, ADMIN_EMAIL, ADMIN_PASSWORD, newClient, adminClient } from './fixtures'
import type { Page } from '@playwright/test'

/**
 * Fluxo completo do administrador pela UI (Edge Function admin-users real):
 * criar empresa + 1º usuário, adicionar usuário, editar, desativar (login bloqueado),
 * desativar empresa, reativar, excluir usuário e excluir empresa.
 */
test.describe.serial('Admin: empresas e usuários', () => {
  const company = uniq('Construtora E2E')
  const owner = { name: 'Paula Dono', email: `${uniq('dono').toLowerCase()}@prumo.test`, password: 'Dono@12345' }
  const staff = { name: 'Rui Operador', email: `${uniq('rui').toLowerCase()}@prumo.test`, password: 'Rui@123456' }

  async function openAdmin(page: Page) {
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
    await expect(page.getByRole('heading', { name: 'Empresas & Usuários' })).toBeVisible()
  }
  const card = (page: Page) => page.locator('div').filter({ has: page.getByRole('button', { name: `Editar ${company}` }) }).last()

  async function expand(page: Page) {
    const btn = page.locator(`main button[aria-expanded]`, { hasText: company })
    if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click()
    await expect(btn).toHaveAttribute('aria-expanded', 'true')
  }

  test('cria empresa e primeiro usuário pela UI', async ({ page }) => {
    await openAdmin(page)
    await page.getByRole('button', { name: 'Nova empresa' }).click()
    const d = dialog(page, 'Nova empresa')
    // validação no cliente
    await d.getByRole('button', { name: 'Criar empresa' }).click()
    await expect(d.getByText('Informe o nome da empresa.')).toBeVisible()

    await d.getByLabel('Nome da empresa').fill(company)
    await d.getByLabel('CNPJ').fill('12345678000199')
    await d.getByLabel('Telefone').fill('11987654321')
    await d.getByLabel('E-mail da empresa').fill('contato@e2e.test')
    await d.getByLabel('Nome completo').fill(owner.name)
    await d.getByLabel('E-mail de acesso').fill(owner.email)
    await d.getByLabel(/^Senha\*?$/).fill(owner.password)
    await d.getByRole('button', { name: 'Criar empresa' }).click()

    await expect(toast(page, 'Empresa e usuário criados.')).toBeVisible()
    const cred = dialog(page, 'Empresa criada')
    await expect(cred).toContainText(owner.email)
    await expect(cred).toContainText(owner.password)
    await cred.getByRole('button', { name: 'Concluir' }).click()

    await expect(page.getByRole('main').getByText(company, { exact: true })).toBeVisible()
    await expand(page)
    await expect(page.getByRole('cell', { name: owner.email })).toBeVisible()
    await expect(page.getByRole('row', { name: new RegExp(owner.email) })).toContainText('Administrador da empresa')
  })

  test('e-mail duplicado mostra erro amigável', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    await openAdmin(page)
    await page.getByRole('button', { name: 'Nova empresa' }).click()
    const d = dialog(page, 'Nova empresa')
    await d.getByLabel('Nome da empresa').fill(uniq('Duplicada'))
    await d.getByLabel('Nome completo').fill('Outro')
    await d.getByLabel('E-mail de acesso').fill(owner.email)
    await d.getByLabel(/^Senha\*?$/).fill('Outra@12345')
    await d.getByRole('button', { name: 'Criar empresa' }).click()
    await expect(toast(page, 'E-mail já cadastrado')).toBeVisible()
    await d.getByRole('button', { name: 'Cancelar' }).click()
  })

  test('novo usuário entra e cai em /empresa', async ({ page }) => {
    await loginAs(page, owner.email, owner.password, /\/empresa$/)
    await expect(page.getByRole('button', { name: /Menu do usuário/ })).toContainText(owner.name)
  })

  test('adiciona e edita usuário da empresa', async ({ page }) => {
    await openAdmin(page)
    await card(page).getByRole('button', { name: 'Adicionar usuário' }).first().click()
    const d = dialog(page, 'Adicionar usuário')
    await d.getByLabel('Nome completo').fill(staff.name)
    await d.getByLabel('E-mail de acesso').fill(staff.email)
    await d.getByLabel(/^Senha\*?$/).fill(staff.password)
    await expect(d.getByLabel('Perfil')).toHaveValue('company_user')
    await d.getByRole('button', { name: 'Adicionar usuário' }).click()
    await expect(toast(page, 'Usuário adicionado.')).toBeVisible()
    await dialog(page, 'Usuário criado').getByRole('button', { name: 'Concluir' }).click()

    await expand(page)
    const row = page.getByRole('row', { name: new RegExp(staff.email) })
    await expect(row).toContainText('Usuário')
    await row.getByRole('button', { name: `Editar ${staff.name}` }).click()
    const e = dialog(page, 'Editar usuário')
    await e.getByLabel('Nome completo').fill('Rui Operador Silva')
    await e.getByLabel('Perfil').selectOption('company_admin')
    await e.getByRole('button', { name: 'Salvar' }).click()
    await expect(toast(page, 'Usuário atualizado.')).toBeVisible()
    staff.name = 'Rui Operador Silva'
    const row2 = page.getByRole('row', { name: new RegExp(staff.email) })
    await expect(row2).toContainText(staff.name)
    await expect(row2).toContainText('Administrador da empresa')
  })

  test('desativar usuário bloqueia o login', async ({ page, browser }) => {
    await openAdmin(page)
    await expand(page)
    await page.getByRole('row', { name: new RegExp(staff.email) }).getByRole('button', { name: `Editar ${staff.name}` }).click()
    const e = dialog(page, 'Editar usuário')
    await e.getByRole('switch', { name: /Usuário ativo/ }).click()
    await e.getByRole('button', { name: 'Salvar' }).click()
    await expect(toast(page, 'Usuário atualizado.')).toBeVisible()
    await expect(page.getByRole('row', { name: new RegExp(staff.email) })).toContainText('Inativo')

    const ctx = await browser.newContext()
    const p2 = await ctx.newPage()
    const errs: string[] = []
    p2.on('pageerror', (er) => errs.push(er.message))
    await login(p2, staff.email, staff.password)
    await expect(p2.getByRole('alert')).toHaveText('Usuário inativo. Fale com o administrador.')
    await expect(p2).toHaveURL(/\/login$/)
    expect(errs).toEqual([])
    await ctx.close()

    // também pela API: GoTrue recusa
    const { error } = await newClient().auth.signInWithPassword({ email: staff.email, password: staff.password })
    expect(error?.message).toMatch(/banned/i)
  })

  test('desativar empresa bloqueia o acesso dos usuários; reativar libera', async ({ page, browser }) => {
    await openAdmin(page)
    await page.getByRole('switch', { name: `Desativar ${company}` }).click()
    await dialog(page, 'Desativar empresa').getByRole('button', { name: 'Desativar' }).click()
    await expect(toast(page, 'Empresa desativada.')).toBeVisible()
    await expect(page.getByRole('switch', { name: `Ativar ${company}` })).toBeVisible()

    const ctx = await browser.newContext()
    const p2 = await ctx.newPage()
    await login(p2, owner.email, owner.password)
    await expect(p2.getByRole('heading', { name: 'Empresa inativa' })).toBeVisible()
    // dados também bloqueados no banco (RLS): nenhuma categoria visível
    const c = newClient()
    await c.auth.signInWithPassword({ email: owner.email, password: owner.password })
    const { data } = await c.from('categories').select('id')
    expect(data).toEqual([])

    await page.getByRole('switch', { name: `Ativar ${company}` }).click()
    await dialog(page, 'Ativar empresa').getByRole('button', { name: 'Ativar' }).click()
    await expect(toast(page, 'Empresa ativada.')).toBeVisible()
    await p2.reload()
    await expect(p2.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
    await ctx.close()
  })

  test('exclui usuário e depois a empresa', async ({ page }) => {
    await openAdmin(page)
    await expand(page)
    await page.getByRole('row', { name: new RegExp(staff.email) }).getByRole('button', { name: `Excluir ${staff.name}` }).click()
    await dialog(page, 'Excluir usuário').getByRole('button', { name: 'Excluir usuário' }).click()
    await expect(toast(page, 'Usuário excluído.')).toBeVisible()
    await expect(page.getByRole('row', { name: new RegExp(staff.email) })).toHaveCount(0)

    await page.getByRole('button', { name: `Excluir ${company}` }).click()
    const d = dialog(page, 'Excluir empresa')
    await expect(d.getByRole('button', { name: 'Excluir definitivamente' })).toBeDisabled()
    await d.getByLabel(`Digite ${company} para confirmar`).fill(company)
    await d.getByRole('button', { name: 'Excluir definitivamente' }).click()
    await expect(toast(page, 'Empresa excluída.')).toBeVisible()
    await expect(page.getByText(company, { exact: true })).toHaveCount(0)

    const { error } = await newClient().auth.signInWithPassword({ email: owner.email, password: owner.password })
    expect(error?.message).toMatch(/Invalid login credentials/)
  })

  test('Edge Function valida senha mínima de 8 caracteres e não deixa empresa órfã', async () => {
    const admin = await adminClient()
    const name = uniq('Senha Curta')
    const { error } = await admin.functions.invoke('admin-users', {
      body: { action: 'create_company_user', company: { name }, user: { email: `${uniq('x')}@prumo.test`, password: '1234567', full_name: 'X' } },
    })
    expect(error).not.toBeNull()
    const body = await (error as { context: Response }).context.json()
    expect(body.error).toBe('A senha deve ter pelo menos 8 caracteres')
    const { data } = await admin.from('companies').select('id').eq('name', name)
    expect(data).toEqual([])
  })
})
