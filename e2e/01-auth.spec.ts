import {
  test,
  expect,
  login,
  loginAs,
  logout,
  signedClient,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ANON_KEY,
  DEMO_EMAIL,
  DEMO_PASSWORD,
  SUPABASE_URL,
} from './fixtures'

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

  test('"Sair" encerra só a sessão deste navegador (outros dispositivos continuam logados)', async ({ page }) => {
    // "outro dispositivo": sessão própria do mesmo usuário
    const other = await signedClient(DEMO_EMAIL, DEMO_PASSWORD)
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    const uiToken = await page.evaluate(() => {
      const k = Object.keys(localStorage).find((x) => x.startsWith('sb-') && x.endsWith('-auth-token'))
      return k ? (JSON.parse(localStorage.getItem(k)!) as { access_token: string }).access_token : null
    })
    expect(uiToken).toBeTruthy()
    const userStatus = async (token: string) =>
      (await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } }))
        .status
    expect(await userStatus(uiToken!)).toBe(200)

    // com scope 'local' o supabase-js limpa a sessão local antes de chamar /logout: espera a resposta do servidor
    const logoutReq = page.waitForResponse(
      (r) => r.url().includes('/auth/v1/logout') && r.request().method() === 'POST',
    )
    await logout(page)
    const res = await logoutReq
    expect(res.url()).toContain('scope=local')
    expect(res.status()).toBe(204)
    await expect(page).toHaveURL(/\/login$/)
    // a sessão do navegador foi revogada no servidor...
    expect(await userStatus(uiToken!)).toBe(403)
    // ...mas a do outro dispositivo continua válida
    expect(await userStatus(other.session.access_token)).toBe(200)
    const { data, error } = await other.client.from('clients_view').select('id').limit(1)
    expect(error).toBeNull()
    expect(data?.length).toBe(1)
  })

  test('rota inexistente mostra página 404', async ({ page }) => {
    await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
    await page.goto('/empresa/nao-existe')
    await expect(page.getByText(/não encontrada/i).first()).toBeVisible()
  })
})
