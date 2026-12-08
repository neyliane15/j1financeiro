import { test, expect, login, loginAs, logout, ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'

test.describe('Autenticação e rotas', () => {
  test('rota protegida sem sessão redireciona para /login', async ({ page }) => {
    await page.goto('/empresa')
    await expect(page).toHaveURL(/\/login$/)
    await page.goto('/admin/empresas')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('login inválido mostra mensagem em português', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/status of 400/)
    await login(page, DEMO_EMAIL, 'senha-errada')
    await expect(page.getByRole('alert')).toHaveText('E-mail ou senha inválidos.')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('admin é redirecionado para /admin/empresas', async ({ page }) => {
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
    await expect(page.getByRole('heading', { name: 'Empresas & Usuários' })).toBeVisible()
    // "/" também leva o admin para a área admin
    await page.goto('/')
    await expect(page).toHaveURL(/\/admin\/empresas$/)
  })

  test('usuário de empresa vai para /empresa, não acessa admin e faz logout', async ({ page }) => {
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
    // aba Admin não aparece
    await expect(page.getByRole('navigation', { name: 'Seções' }).getByRole('link', { name: 'Admin' })).toHaveCount(0)
    await page.goto('/admin/empresas')
    await expect(page).toHaveURL(/\/empresa$/)
    // sessão persiste após reload
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
    await logout(page)
    await page.goto('/empresa')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('rota inexistente mostra página 404', async ({ page }) => {
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    await page.goto('/empresa/nao-existe')
    await expect(page.getByText(/não encontrada/i).first()).toBeVisible()
  })
})
