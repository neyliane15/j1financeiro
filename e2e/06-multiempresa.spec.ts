import { test, expect, loginAs, createCompany, signedClient, categoryId, SUPABASE_URL, ANON_KEY, type TestCompany } from './fixtures'

/** Isolamento entre empresas: UI e chamadas REST diretas com o token do usuário. */
let A: TestCompany
let B: TestCompany
let clientA = ''
let payableA = ''
let catA = ''

test.beforeAll(async () => {
  A = await createCompany(`Empresa A ${Date.now()}`)
  B = await createCompany(`Empresa B ${Date.now()}`)
  const { client } = await signedClient(A.email, A.password)
  const mat = await categoryId(client, 'Materiais')
  catA = mat
  const p = await client.from('accounts_payable').insert({ description: 'Segredo da A', amount: 999, due_date: '2025-02-01', category_id: mat }).select('id').single()
  expect(p.error).toBeNull()
  payableA = p.data!.id
  const r = await client.from('accounts_receivable').insert({ description: 'Receita da A', amount: 5000, due_date: '2025-02-01', received_date: '2025-02-01' })
  expect(r.error).toBeNull()
  const c = await client.from('clients').insert({ name: 'Obra secreta da A' }).select('id').single()
  expect(c.error).toBeNull()
  clientA = c.data!.id
  const e = await client.from('client_cash_entries').insert({ client_id: clientA, category: 'Aporte', type: 'entrada', amount: 100 })
  expect(e.error).toBeNull()
})

test('UI: usuário da Empresa B não vê dados da Empresa A', async ({ page, consoleGuard }) => {
  consoleGuard.allow(/status of 40[0-9]/)
  await loginAs(page, B.email, B.password, /\/empresa$/)
  await page.goto('/empresa/contas-pagar?inicio=2020-01&fim=2030-12')
  await expect(page.getByText('Nenhuma conta a pagar neste período')).toBeVisible()
  await expect(page.getByText('Segredo da A')).toHaveCount(0)
  await page.goto('/empresa/fluxo-caixa?inicio=2025-01&fim=2025-03')
  await expect(page.getByRole('table', { name: 'Fluxo de caixa mensal' }).locator('tfoot')).toContainText('R$ 0,00')
  await expect(page.getByText('R$ 5.000,00')).toHaveCount(0)
  await page.goto('/cliente')
  await expect(page.getByText('Nenhum cliente cadastrado')).toBeVisible()
  // acesso direto pela URL ao cliente da A
  await page.goto(`/cliente/${clientA}/caixa`)
  await expect(page.getByText('Obra secreta da A')).toHaveCount(0)
  await expect(page.getByText(/não encontrado/i).first()).toBeVisible()
})

test('REST direto com o token da Empresa B', async () => {
  const { client: b, session } = await signedClient(B.email, B.password)

  for (const t of ['accounts_payable', 'accounts_payable_view', 'accounts_receivable', 'clients', 'clients_view', 'client_cash_entries', 'client_cash_view', 'cash_transactions', 'budget_items']) {
    const { data, error } = await b.from(t).select('*')
    expect(error, t).toBeNull()
    expect(data, t).toEqual([])
  }
  const { data: comps } = await b.from('companies').select('id')
  expect(comps).toEqual([{ id: B.companyId }])
  const { data: profs } = await b.from('profiles').select('id')
  expect(profs!.map((p) => p.id)).toEqual([B.userId])
  const { data: cats } = await b.from('categories').select('company_id')
  expect(new Set(cats!.map((c) => c.company_id))).toEqual(new Set([B.companyId]))

  // update/delete em registro da A não afeta nada
  const upd = await b.from('accounts_payable').update({ amount: 1 }).eq('id', payableA).select()
  expect(upd.data).toEqual([])
  const del = await b.from('accounts_payable').delete().eq('id', payableA).select()
  expect(del.data).toEqual([])

  // insert apontando para a empresa A é recusado pelo RLS
  const ins = await b.from('accounts_payable').insert({ company_id: A.companyId, description: 'invasão', amount: 1, due_date: '2025-01-01' })
  expect(ins.error?.code).toBe('42501')
  const insCash = await b.from('client_cash_entries').insert({ client_id: clientA, category: 'x', type: 'entrada', amount: 1 })
  expect(insCash.error?.code).toBe('23503') // cliente de outra empresa

  // referências cruzadas: categoria / cliente da A em registros da própria B
  const insCat = await b.from('accounts_payable').insert({ description: 'cat da A', amount: 1, due_date: '2025-01-01', category_id: catA })
  expect(insCat.error?.code).toBe('23503')
  const insRecCli = await b.from('accounts_receivable').insert({ description: 'cli da A', amount: 1, due_date: '2025-01-01', client_id: clientA })
  expect(insRecCli.error?.code).toBe('23503')
  const insBudget = await b.from('budget_items').insert({ client_id: clientA, description: 'item', unit_price: 1 })
  expect(insBudget.error?.code).toBe('23503')
  // mover um registro próprio para a empresa A também é barrado (WITH CHECK)
  const own = await b.from('cash_transactions').insert({ description: 'próprio', type: 'entrada', amount: 1 }).select('id').single()
  expect(own.error).toBeNull()
  const move = await b.from('cash_transactions').update({ company_id: A.companyId }).eq('id', own.data!.id)
  expect(move.error?.code).toBe('42501')
  // nenhum dado da B vazou para a A
  const { client: aCheck } = await signedClient(A.email, A.password)
  const { data: aCash } = await aCheck.from('cash_transactions').select('id')
  expect(aCash).toEqual([])

  // RPC com p_company_id da A é ignorado para não-admin
  const flow = await b.rpc('rpc_cash_flow', { p_start: '2025-02-01', p_end: '2025-02-28', p_company_id: A.companyId })
  expect(flow.error).toBeNull()
  expect(Number(flow.data[0].entradas)).toBe(0)
  const dash = await b.rpc('rpc_company_dashboard', { p_company_id: A.companyId })
  expect(dash.data.total_clientes).toBe(0)

  // fetch cru com o JWT do usuário B
  const raw = await fetch(`${SUPABASE_URL}/rest/v1/accounts_payable?id=eq.${payableA}`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${session.access_token}` },
  })
  expect(raw.status).toBe(200)
  expect(await raw.json()).toEqual([])

  // registro continua intacto para a A
  const { client: a } = await signedClient(A.email, A.password)
  const { data: still } = await a.from('accounts_payable').select('amount').eq('id', payableA).single()
  expect(Number(still!.amount)).toBe(999)

  // usuário B não consegue se promover a admin nem trocar de empresa
  const esc = await b.from('profiles').update({ role: 'admin' }).eq('id', B.userId)
  expect(esc.error?.message).toMatch(/Sem permissão/)
  const esc2 = await b.from('profiles').update({ company_id: A.companyId }).eq('id', B.userId)
  expect(esc2.error?.message).toMatch(/Sem permissão/)

  // nem chamar a Edge Function de admin
  const fn = await b.functions.invoke('admin-users', { body: { action: 'list_users' } })
  expect(fn.error).not.toBeNull()
  expect((fn.error as { context?: Response }).context?.status).toBe(403)
})

test('anônimo (só anon key) não lê nada', async () => {
  const relations = [
    'companies', 'profiles', 'categories', 'accounts_payable', 'accounts_payable_view', 'accounts_receivable',
    'accounts_receivable_view', 'cash_transactions', 'clients', 'clients_view', 'client_cash_entries',
    'client_cash_view', 'budget_items',
  ]
  for (const t of relations) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${t}?select=*`, { headers: { apikey: ANON_KEY } })
    expect([401, 403], t).toContain(res.status)
  }
  // RPCs também são negadas ao anon (no Supabase o EXECUTE vem por default privileges)
  for (const [fn, args] of [
    ['rpc_company_dashboard', {}],
    ['rpc_cash_flow', { p_start: '2025-01-01', p_end: '2025-12-31' }],
    ['rpc_dre', { p_start: '2025-01-01', p_end: '2025-12-31' }],
    ['is_admin', {}],
  ] as const) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })
    expect([401, 403], fn).toContain(res.status)
  }
  // inserir anonimamente também é negado
  const ins = await fetch(`${SUPABASE_URL}/rest/v1/companies`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'anon' }),
  })
  expect([401, 403]).toContain(ins.status)
  const fn = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, { method: 'POST', body: '{"action":"list_users"}' })
  expect(fn.status).toBe(401)
  // a própria função recusa a anon key (não é um usuário) e tokens forjados
  for (const token of [ANON_KEY, 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.assinatura-falsa']) {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{"action":"list_users"}',
    })
    expect(r.status).toBe(401)
    expect(JSON.stringify(await r.json())).not.toMatch(/service_role|SERVICE_ROLE|eyJ/)
  }
  // CORS do preflight (chamada do navegador a partir do domínio da Vercel)
  const pre = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://prumo.vercel.app', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, x-client-info, apikey, content-type' },
  })
  expect(pre.ok).toBe(true)
  expect(pre.headers.get('access-control-allow-headers') ?? '').toMatch(/authorization/i)
})
