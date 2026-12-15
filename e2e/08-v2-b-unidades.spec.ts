import { test, expect, loginAs, DEMO_EMAIL, DEMO_PASSWORD } from './fixtures'
import {
  U_ARQ,
  U_ENG,
  demoClient,
  expectLabelValue,
  monthBounds,
  n,
  round2,
  settled,
  sum,
  todayBR,
  unitPill,
} from './v2-helpers'

/**
 * Unidades de negócio (CONTRATO_V2 §1): o seletor Todas / J1 Engenharia / J1 Arquitetura muda os números
 * do Dashboard, Contas a Pagar, Fluxo de Caixa, DRE e DRE x Caixa. Os valores esperados são calculados aqui,
 * direto das tabelas (REST), sem usar as RPCs de relatório.
 */
type Unit = { name: string; id: string | null }
/** pseudo-unidade "Sem unidade" (só registros com business_unit_id nulo) */
const NO_UNIT = '00000000-0000-0000-0000-000000000000'
const UNITS: Unit[] = [
  { name: 'Todas', id: null },
  { name: 'J1 Engenharia', id: U_ENG },
  { name: 'J1 Arquitetura', id: U_ARQ },
  { name: 'Sem unidade', id: NO_UNIT },
]

interface Pay { amount: number; paid_amount: number | null; paid_date: string | null; due_date: string; competence_date: string; business_unit_id: string | null; categories: { dre_group: string } | null }
interface Rec { amount: number; received_amount: number | null; received_date: string | null; due_date: string; competence_date: string; business_unit_id: string | null; categories: { dre_group: string } | null }
interface Tx { amount: number; type: 'entrada' | 'saida'; transaction_date: string; business_unit_id: string | null; categories: { dre_group: string } | null }

let pays: Pay[] = []
let recs: Rec[] = []
let txs: Tx[] = []
const today = todayBR()
const mes = monthBounds(today)
// período padrão das telas (6M): do 1º dia de 5 meses atrás até o fim do mês corrente
const p6 = { start: monthBounds(today, -5).start, end: mes.end }

test.beforeAll(async () => {
  const c = await demoClient()
  const p = await c.from('accounts_payable').select('amount,paid_amount,paid_date,due_date,competence_date,business_unit_id,categories(dre_group)')
  const r = await c.from('accounts_receivable').select('amount,received_amount,received_date,due_date,competence_date,business_unit_id,categories(dre_group)')
  const t = await c.from('cash_transactions').select('amount,type,transaction_date,business_unit_id,categories(dre_group)')
  expect(p.error ?? r.error ?? t.error).toBeNull()
  pays = (p.data as unknown as Pay[]).map((x) => ({ ...x, amount: n(x.amount), paid_amount: x.paid_amount === null ? null : n(x.paid_amount) }))
  recs = (r.data as unknown as Rec[]).map((x) => ({ ...x, amount: n(x.amount), received_amount: x.received_amount === null ? null : n(x.received_amount) }))
  txs = (t.data as unknown as Tx[]).map((x) => ({ ...x, amount: n(x.amount) }))
  // sanidade: o seed tem lançamentos nas duas unidades e sem unidade
  expect(pays.some((x) => x.business_unit_id === U_ENG) && pays.some((x) => x.business_unit_id === U_ARQ)).toBe(true)
  expect(pays.some((x) => x.business_unit_id === null)).toBe(true)
})

const inUnit = (u: Unit) => (x: { business_unit_id: string | null }) =>
  !u.id || (u.id === NO_UNIT ? x.business_unit_id === null : x.business_unit_id === u.id)
const between = (d: string | null, a: string, b: string) => !!d && d >= a && d <= b

function expected(u: Unit) {
  const P = pays.filter(inUnit(u))
  const R = recs.filter(inUnit(u))
  const T = txs.filter(inUnit(u))
  const paidAmt = (x: Pay) => x.paid_amount ?? x.amount
  const recAmt = (x: Rec) => x.received_amount ?? x.amount
  const signedTx = (x: Tx) => (x.type === 'entrada' ? x.amount : -x.amount)
  // fluxo (regime de caixa) no período de 6 meses
  const entradas = round2(
    sum(R.filter((x) => between(x.received_date, p6.start, p6.end)), recAmt) +
      sum(T.filter((x) => x.type === 'entrada' && between(x.transaction_date, p6.start, p6.end)), (x) => x.amount),
  )
  const saidas = round2(
    sum(P.filter((x) => between(x.paid_date, p6.start, p6.end)), paidAmt) +
      sum(T.filter((x) => x.type === 'saida' && between(x.transaction_date, p6.start, p6.end)), (x) => x.amount),
  )
  // DRE (competência): receitas somam, demais grupos subtraem; sem categoria = receita bruta (receber) /
  // despesa operacional (pagar) / conforme o tipo (avulso)
  const pos = (g: string | undefined, fallbackPositive: boolean) =>
    g ? g === 'receita_bruta' || g === 'receitas_financeiras' : fallbackPositive
  const dre = round2(
    sum(R.filter((x) => between(x.competence_date, p6.start, p6.end)), (x) => (pos(x.categories?.dre_group, true) ? x.amount : -x.amount)) +
      sum(P.filter((x) => between(x.competence_date, p6.start, p6.end)), (x) => (pos(x.categories?.dre_group, false) ? x.amount : -x.amount)) +
      sum(T.filter((x) => between(x.transaction_date, p6.start, p6.end)), (x) =>
        pos(x.categories?.dre_group, x.type === 'entrada') ? x.amount : -x.amount,
      ),
  )
  return {
    vencidosPagar: sum(P.filter((x) => !x.paid_date && x.due_date < today), (x) => x.amount),
    vencidosReceber: sum(R.filter((x) => !x.received_date && x.due_date < today), (x) => x.amount),
    aPagarMes: sum(P.filter((x) => !x.paid_date && between(x.due_date, mes.start, mes.end)), (x) => x.amount),
    aReceberMes: sum(R.filter((x) => !x.received_date && between(x.due_date, mes.start, mes.end)), (x) => x.amount),
    saldoCaixa: round2(sum(R.filter((x) => x.received_date), recAmt) - sum(P.filter((x) => x.paid_date), paidAmt) + sum(T, signedTx)),
    entradas,
    saidas,
    saldoPeriodo: round2(entradas - saidas),
    dre,
  }
}

test('seletor de unidade muda os números do Dashboard, Fluxo, DRE e DRE x Caixa', async ({ page }) => {
  const all = expected(UNITS[0])
  const eng = expected(UNITS[1])
  const arq = expected(UNITS[2])
  // as unidades são de fato diferentes entre si e de "Todas"
  expect(eng.vencidosPagar).not.toBe(arq.vencidosPagar)
  expect(all.dre).not.toBe(eng.dre)
  // "Todas" = J1 Engenharia + J1 Arquitetura + Sem unidade (nada fica de fora nem é contado duas vezes)
  const sem = expected(UNITS[3])
  for (const k of Object.keys(all) as (keyof typeof all)[]) {
    expect(round2(eng[k] + arq[k] + sem[k]), k).toBe(round2(all[k]))
  }
  expect(sem.saldoCaixa).not.toBe(0)

  await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
  const group = page.getByRole('radiogroup', { name: 'Unidade de negócio' })
  // "Sem unidade" aparece porque o seed tem contas/lançamentos sem unidade
  await expect(group.getByRole('radio')).toHaveText(['Todas', 'J1 Arquitetura', 'J1 Engenharia', 'Sem unidade'])
  await expect(unitPill(page, 'Todas')).toHaveAttribute('aria-checked', 'true')

  for (const u of UNITS) {
    const e = expected(u)
    await page.goto('/empresa')
    await unitPill(page, u.name).click()
    await expect(unitPill(page, u.name)).toHaveAttribute('aria-checked', 'true')
    if (u.id) await expect(page).toHaveURL(new RegExp(`unidade=${u.id}`))
    else await expect(page).not.toHaveURL(/unidade=/)
    await settled(page)
    await expectLabelValue(page, 'Vencidos a pagar', e.vencidosPagar)
    await expectLabelValue(page, 'Vencidos a receber', e.vencidosReceber)
    await expectLabelValue(page, 'A pagar no mês', e.aPagarMes)
    await expectLabelValue(page, 'A receber no mês', e.aReceberMes)
    await expectLabelValue(page, 'Saldo de caixa', e.saldoCaixa)
    await expectLabelValue(page, 'Resultado do período', e.dre)

    // a escolha é lembrada nas outras telas (localStorage por empresa), mesmo sem ?unidade na URL
    await page.getByRole('link', { name: 'Fluxo de Caixa' }).first().click()
    await expect(page).toHaveURL(/fluxo-caixa/)
    await expect(unitPill(page, u.name)).toHaveAttribute('aria-checked', 'true')
    await settled(page)
    await expectLabelValue(page, 'Entradas', e.entradas)
    await expectLabelValue(page, 'Saídas', e.saidas)
    await expectLabelValue(page, 'Saldo do período', e.saldoPeriodo)

    await page.getByRole('link', { name: 'DRE', exact: true }).first().click()
    await expect(page).toHaveURL(/\/empresa\/dre/)
    await expect(unitPill(page, u.name)).toHaveAttribute('aria-checked', 'true')
    await settled(page)
    await expectLabelValue(page, 'Resultado líquido', e.dre)

    await page.getByRole('link', { name: 'DRE x Caixa' }).first().click()
    await expect(page).toHaveURL(/comparativo/)
    await settled(page)
    await expectLabelValue(page, 'Resultado DRE', e.dre)
    await expectLabelValue(page, 'Saldo de caixa', e.saldoPeriodo)
  }
})

test('Contas a Pagar por unidade; seleção persiste na URL e após recarregar', async ({ page }) => {
  await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
  for (const u of UNITS) {
    const venc = pays.filter(inUnit(u)).filter((x) => !x.paid_date && x.due_date < today)
    await page.goto(`/empresa/contas-pagar?status=vencido${u.id ? `&unidade=${u.id}` : ''}`)
    if (!u.id) await unitPill(page, 'Todas').click()
    await expect(unitPill(page, u.name)).toHaveAttribute('aria-checked', 'true')
    await settled(page)
    const table = page.getByRole('table', { name: 'Contas a Pagar' })
    await expect(table.locator('tbody tr')).toHaveCount(venc.length)
    await expect(table.locator('tfoot')).toContainText(sum(venc, (x) => x.amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 }))
    // coluna "Unidade" só aparece em "Todas"
    await expect(table.getByRole('columnheader', { name: 'Unidade' })).toHaveCount(u.id ? 0 : 1)
  }
  // persistência: URL ?unidade= e recarregar mantêm a unidade
  await page.goto('/empresa/dre')
  await unitPill(page, 'J1 Engenharia').click()
  await expect(page).toHaveURL(new RegExp(`unidade=${U_ENG}`))
  await page.reload()
  await expect(unitPill(page, 'J1 Engenharia')).toHaveAttribute('aria-checked', 'true')
  await page.goto('/empresa')
  await expect(unitPill(page, 'J1 Engenharia')).toHaveAttribute('aria-checked', 'true')
  // link com ?unidade= de outra unidade vence o localStorage
  await page.goto(`/empresa/comparativo?unidade=${U_ARQ}`)
  await expect(unitPill(page, 'J1 Arquitetura')).toHaveAttribute('aria-checked', 'true')
  // id inválido (ex.: de outra empresa) cai em "Todas"
  await page.goto('/empresa/dre?unidade=00000000-0000-4000-8000-00000000dead')
  await expect(unitPill(page, 'Todas')).toHaveAttribute('aria-checked', 'true')
  await unitPill(page, 'Todas').click()
})
