import type { Page } from '@playwright/test'
import {
  test,
  expect,
  loginAs,
  logout,
  createCompany,
  signedClient,
  SUPABASE_URL,
  ANON_KEY,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  DEMO_EMAIL,
  DEMO_PASSWORD,
  type TestCompany,
} from './fixtures'
import { BK_INTER, BK_ITAU, CL_BRJ, DEMO_COMPANY, U_ENG } from './v2-helpers'

/**
 * Isolamento multiempresa das tabelas/visões da V2 (cadastros, unidades, bancos, centros,
 * extratos, transferências, custos J1): REST direto com o token de outra empresa e UI.
 */
const DEMO_NAME = 'J1 Construções Demo'
let B: TestCompany
let partyB = ''

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  B = await createCompany(`Construtora Isolada ${Date.now()}`)
  const { client } = await signedClient(B.email, B.password)
  const p = await client.from('parties').insert({ type: 'fornecedor', name: 'FORNECEDOR EXCLUSIVO B' }).select('id').single()
  expect(p.error).toBeNull()
  partyB = p.data!.id
})

test('REST: empresa B não lê, não altera e não referencia dados V2 da empresa demo', async () => {
  const { client: b, session } = await signedClient(B.email, B.password)
  const { client: demo } = await signedClient(DEMO_EMAIL, DEMO_PASSWORD)

  // ids reais da demo (lidos com o token da demo)
  const one = async (t: string, filter: Record<string, string> = {}) => {
    let q = demo.from(t).select('id')
    for (const [k, v] of Object.entries(filter)) q = q.eq(k, v)
    const { data, error } = await q.limit(1).single()
    expect(error, t).toBeNull()
    return data!.id as string
  }
  const demoParty = await one('parties', { name: 'SILFERRO' })
  const demoLine = await one('bank_statement_lines')
  const demoTransfer = await one('bank_transfers')
  const demoCenter = await one('cost_centers', { client_id: CL_BRJ })
  const demoPayable = await one('accounts_payable')

  // leitura: nada da demo aparece para B
  for (const t of [
    'parties', 'business_units', 'bank_accounts', 'bank_transfers', 'bank_statement_lines',
    'obra_costs_view', 'bank_account_balances_view', 'accounts_payable_view', 'accounts_receivable_view', 'clients_view',
  ]) {
    const { data, error } = await b.from(t).select('*')
    expect(error, t).toBeNull()
    const foreign = (data as { company_id?: string }[]).filter((r) => r.company_id !== B.companyId)
    expect(foreign, t).toEqual([])
  }
  const { data: parties } = await b.from('parties').select('name')
  expect(parties).toEqual([{ name: 'FORNECEDOR EXCLUSIVO B' }])
  const { data: centers } = await b.from('cost_centers').select('name, company_id').order('name')
  expect(centers).toEqual([
    { name: 'Administrativo', company_id: B.companyId },
    { name: 'Comercial', company_id: B.companyId },
  ])
  for (const [t, id] of [
    ['parties', demoParty], ['bank_accounts', BK_ITAU], ['business_units', U_ENG],
    ['bank_statement_lines', demoLine], ['bank_transfers', demoTransfer], ['cost_centers', demoCenter],
  ] as const) {
    const { data } = await b.from(t).select('id').eq('id', id)
    expect(data, t).toEqual([])
  }

  // fetch cru com o JWT de B
  const raw = await fetch(`${SUPABASE_URL}/rest/v1/parties?id=eq.${demoParty}`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${session.access_token}` },
  })
  expect(raw.status).toBe(200)
  expect(await raw.json()).toEqual([])

  // update / delete em registros da demo: 0 linhas afetadas
  for (const [t, id, patch] of [
    ['parties', demoParty, { name: 'HACK' }],
    ['bank_accounts', BK_ITAU, { initial_balance: 1 }],
    ['business_units', U_ENG, { name: 'HACK' }],
    ['bank_statement_lines', demoLine, { status: 'ignorado' }],
    ['cost_centers', demoCenter, { name: 'HACK' }],
  ] as const) {
    const upd = await b.from(t).update(patch).eq('id', id).select()
    expect(upd.data, `update ${t}`).toEqual([])
    const del = await b.from(t).delete().eq('id', id).select()
    expect(del.data, `delete ${t}`).toEqual([])
  }

  // insert com company_id da demo: RLS
  const insCo = await b.from('parties').insert({ company_id: DEMO_COMPANY, type: 'fornecedor', name: 'invasão' })
  expect(insCo.error?.code).toBe('42501')
  const insBk = await b.from('bank_accounts').insert({ company_id: DEMO_COMPANY, name: 'invasão' })
  expect(insBk.error?.code).toBe('42501')

  // referências cruzadas (FK para registro de outra empresa) em registros da própria B
  const cross: [string, Record<string, unknown>][] = [
    ['accounts_payable', { description: 'x', amount: 1, due_date: '2026-01-01', party_id: demoParty }],
    ['accounts_payable', { description: 'x', amount: 1, due_date: '2026-01-01', bank_account_id: BK_ITAU }],
    ['accounts_payable', { description: 'x', amount: 1, due_date: '2026-01-01', business_unit_id: U_ENG }],
    ['accounts_payable', { description: 'x', amount: 1, due_date: '2026-01-01', cost_center_id: demoCenter }],
    ['accounts_receivable', { description: 'x', amount: 1, due_date: '2026-01-01', bank_account_id: BK_INTER }],
    ['cash_transactions', { description: 'x', type: 'saida', amount: 1, party_id: demoParty }],
    ['cash_transactions', { description: 'x', type: 'saida', amount: 1, bank_account_id: BK_ITAU }],
    ['bank_statement_lines', { bank_account_id: BK_ITAU, line_date: '2026-01-01', description: 'x', amount: 1 }],
    ['bank_accounts', { name: 'conta B', business_unit_id: U_ENG }],
  ]
  for (const [t, row] of cross) {
    const r = await b.from(t).insert(row)
    expect(r.error?.code, `${t} ${JSON.stringify(row)}`).toBe('23503')
  }
  const own = await b.from('bank_accounts').insert({ name: 'Conta própria B' }).select('id').single()
  expect(own.error).toBeNull()
  const tr = await b.from('bank_transfers').insert({ from_account_id: own.data!.id, to_account_id: BK_ITAU, amount: 10 })
  expect(tr.error?.code).toBe('23503')

  // RPC de sugestões com conta da demo: vazio; dashboard filtrando unidade da demo: zero
  const sug = await b.rpc('rpc_reconciliation_suggestions', { p_bank_account_id: BK_ITAU })
  expect(sug.error).toBeNull()
  expect(sug.data).toEqual([])
  const dash = await b.rpc('rpc_company_dashboard', { p_company_id: DEMO_COMPANY, p_business_unit_id: U_ENG })
  expect(dash.error).toBeNull()
  expect(dash.data.total_clientes).toBe(0)

  // dados da demo continuam intactos
  const { data: still } = await demo.from('parties').select('name').eq('id', demoParty).single()
  expect(still!.name).toBe('SILFERRO')
  const { data: pay } = await demo.from('accounts_payable').select('id').eq('id', demoPayable)
  expect(pay).toHaveLength(1)
  // e a demo também não enxerga o cadastro de B
  const { data: seeB } = await demo.from('parties').select('id').eq('id', partyB)
  expect(seeB).toEqual([])
  await b.from('bank_accounts').delete().eq('id', own.data!.id)
})

async function expectEmptyB(page: Page) {
  await page.goto('/cadastros/fornecedores')
  await expect(page.getByText('FORNECEDOR EXCLUSIVO B')).toBeVisible()
  await expect(page.getByText('SILFERRO')).toHaveCount(0)
  await page.goto('/cadastros/prestadores')
  await expect(page.getByText('Nenhum prestador cadastrado')).toBeVisible()
  await page.goto('/cadastros/colaboradores')
  await expect(page.getByText('Nenhum colaborador cadastrado')).toBeVisible()
  await page.goto('/cadastros/configuracoes?aba=unidades')
  await expect(page.getByText('Nenhuma unidade cadastrada')).toBeVisible()
  await page.goto('/cadastros/configuracoes?aba=bancos')
  await expect(page.getByText('Nenhuma conta bancária', { exact: true })).toBeVisible()
  await expect(page.getByText('Itaú PJ')).toHaveCount(0)
  await page.goto('/empresa/conciliacao')
  await expect(page.getByText('Nenhuma conta bancária cadastrada')).toBeVisible()
  await page.goto('/cliente/arquivo')
  await expect(page.getByText(/^Nenhuma obra/).first()).toBeVisible()
  await expect(page.getByText('Edifício Aurora')).toHaveCount(0)
  // URL direta para a obra da demo
  await page.goto(`/cliente/${CL_BRJ}/caixa`)
  await expect(page.getByText(/não encontrado/i).first()).toBeVisible()
  await expect(page.getByText('CAMBOINHAS')).toHaveCount(0)
}

test('UI: usuário da empresa B vê só os próprios cadastros e estados vazios', async ({ page, consoleGuard }) => {
  consoleGuard.allow(/status of 40[0-9]/)
  await loginAs(page, B.email, B.password, /\/empresa$/)
  await expectEmptyB(page)
})

test('admin: seletor de empresa troca os cadastros V2 sem misturar', async ({ page, consoleGuard }) => {
  consoleGuard.allow(/status of 40[0-9]/)
  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD, /\/admin\/empresas$/)
  const pick = async (name: string) => {
    await page.getByRole('button', { name: /Empresa visualizada|Selecionar empresa/ }).click()
    await page.getByRole('listbox', { name: 'Empresas' }).getByRole('option', { name: new RegExp(`^${name}`) }).click()
    await expect(page.getByTestId('active-company-name').first()).toHaveText(name)
  }
  await page.goto('/cadastros/fornecedores')
  await pick(DEMO_NAME)
  await expect(page.getByText('SILFERRO').first()).toBeVisible()
  await expect(page.getByText('FORNECEDOR EXCLUSIVO B')).toHaveCount(0)
  await page.goto('/cadastros/configuracoes?aba=bancos')
  await expect(page.getByText('Itaú PJ').first()).toBeVisible()

  await pick(B.name)
  await expectEmptyB(page)
  await logout(page)
})
