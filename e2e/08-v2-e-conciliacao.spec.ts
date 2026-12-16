import { test, expect, loginAs, dialog, toast, createCompany, signedClient, type TestCompany } from './fixtures'
import { addDays, mainText, n, todayBR } from './v2-helpers'
import type { Locator, Page } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Conciliação bancária (CONTRATO_V2 §3) numa empresa nova (números exatos):
 * importar OFX e CSV (sem duplicar), sugestão/conciliar/desfazer, conciliar automaticamente,
 * criar lançamento a partir da linha, ignorar, transferência entre contas e cards sistema × extrato.
 */
const today = todayBR()
const d = (k: number) => addDays(today, k)
const ofxDate = (iso: string) => iso.replace(/-/g, '') + '120000[-3:BRT]'

let co: TestCompany
let api: SupabaseClient
let bankA = ''
let bankB = ''
let payable = ''
let receivable = ''

function ofx(lines: [string, number, string, string][]) {
  const trns = lines
    .map(
      ([fitid, amt, memo, date]) => `<STMTTRN>
<TRNTYPE>${amt < 0 ? 'DEBIT' : 'CREDIT'}
<DTPOSTED>${ofxDate(date)}
<TRNAMT>${amt.toFixed(2)}
<FITID>${fitid}
<CHECKNUM>${fitid.slice(-3)}
<MEMO>${memo}
</STMTTRN>`,
    )
    .join('\n')
  return `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>${ofxDate(today)}<LANGUAGE>POR</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<STMTRS><CURDEF>BRL
<BANKACCTFROM><BANKID>0341<ACCTID>12345-6<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>${ofxDate(d(-30))}<DTEND>${ofxDate(today)}
${trns}
</BANKTRANLIST>
<LEDGERBAL><BALAMT>11654.10<DTASOF>${ofxDate(today)}</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>
`
}

const OFX_FILE = () => ({
  name: 'extrato-banco-a.ofx',
  mimeType: 'application/x-ofx',
  buffer: Buffer.from(
    ofx([
      ['T0001', -1500, 'PAG FORNECEDOR X', d(-5)],
      ['T0002', 3000, 'PIX RECEBIDO CLIENTE Z', d(-3)],
      ['T0003', -45.9, 'TARIFA PACOTE', d(-2)],
      ['T0004', 200, 'PIX NAO IDENTIFICADO', d(-1)],
    ]),
  ),
})
const br = (iso: string) => iso.split('-').reverse().join('/')
const CSV_FILE = () => ({
  name: 'extrato-banco-a.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    '﻿Data;Histórico;Documento;Crédito;Débito;Saldo\r\n' +
      `${br(d(-1))};PIX RECEBIDO CLIENTE Y;9001;1.234,56;;12.888,66\r\n` +
      `${br(today)};TARIFA DOC;9002;;-12,00;12.876,66\r\n`,
  ),
})

test.beforeAll(async () => {
  co = await createCompany(`Conciliação ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const a = await api
    .from('bank_accounts')
    .insert([
      { name: 'Banco A', bank_name: 'Itaú', account_number: '12345-6', initial_balance: 10000, initial_balance_date: d(-30) },
      { name: 'Banco B', bank_name: 'Inter', account_number: '777-1', initial_balance: 5000, initial_balance_date: d(-30) },
    ])
    .select('id,name')
  expect(a.error).toBeNull()
  bankA = a.data!.find((x) => x.name === 'Banco A')!.id
  bankB = a.data!.find((x) => x.name === 'Banco B')!.id
  // pagamento sem conta bancária (a conciliação preenche) e recebimento já na conta A
  const p = await api.from('accounts_payable').insert({
    description: 'Cimento', supplier: 'Fornecedor X', amount: 1500, due_date: d(-5), paid_date: d(-5), paid_amount: 1500,
  }).select('id').single()
  const r = await api.from('accounts_receivable').insert({
    description: 'Medição', customer: 'Cliente Z', amount: 3000, due_date: d(-3), received_date: d(-3), received_amount: 3000, bank_account_id: bankA,
  }).select('id').single()
  expect(p.error ?? r.error).toBeNull()
  payable = p.data!.id
  receivable = r.data!.id
})

async function balances() {
  const { data } = await api.from('bank_account_balances_view').select('*').order('name')
  return Object.fromEntries(data!.map((b) => [b.name, { sis: n(b.saldo_sistema), ext: n(b.saldo_extrato), dif: n(b.diferenca), pend: n(b.linhas_pendentes) }]))
}

const card = (page: Page, name: string) => page.getByRole('listitem', { name: `Conta ${name}` })
async function expectCard(c: Locator, sis: string, ext: string, dif: string) {
  await expect
    .poll(async () => (await c.innerText()).replace(/\u00a0/g, ' ').replace(/\s+/g, ' '))
    .toContain(`Saldo sistema ${sis} Saldo extrato ${ext} Diferença ${dif}`)
}
const lineRow = (page: Page, text: string) => page.getByRole('table', { name: 'Linhas do extrato' }).locator('tbody tr', { hasText: text })

test('importa OFX e CSV sem duplicar, concilia, desfaz, cria lançamento, ignora e transfere entre contas', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.getByRole('link', { name: 'Conciliação' }).first().click()
  await expect(page.getByRole('heading', { name: 'Conciliação bancária' })).toBeVisible()
  await expect(card(page, 'Banco A')).toBeVisible()
  await expect(card(page, 'Banco B')).toBeVisible()
  await expectCard(card(page, 'Banco A'), 'R$ 13.000,00', 'R$ 10.000,00', 'R$ 3.000,00')
  await expect(card(page, 'Banco A')).toContainText('Nenhum extrato importado')
  await card(page, 'Banco A').click()
  await expect(page.getByText('Nenhum extrato importado').last()).toBeVisible()

  // ---------- OFX ----------
  await page.getByRole('button', { name: 'Importar extrato' }).first().click()
  let m = dialog(page, 'Importar extrato')
  await m.getByLabel('Arquivo do extrato').setInputFiles(OFX_FILE())
  await expect(m.getByText('4 novas')).toBeVisible()
  const prev = m.getByRole('table', { name: 'Prévia do extrato' })
  await expect(prev.locator('tbody tr')).toHaveCount(4)
  await expect(prev.locator('tbody tr').first()).toContainText(br(d(-5)))
  await expect(prev.locator('tbody tr').first()).toContainText('-R$ 1.500,00')
  await m.getByRole('button', { name: 'Importar 4 linhas' }).click()
  await expect(toast(page, '4 linhas importadas.')).toBeVisible()
  await expect(m).toBeHidden()
  await expectCard(card(page, 'Banco A'), 'R$ 13.000,00', 'R$ 11.654,10', 'R$ 1.345,90')
  await expect(card(page, 'Banco A')).toContainText('4 pendentes')
  await expect(card(page, 'Banco A')).toContainText(`Última importação em ${br(today)}`)

  // reimportar o mesmo OFX: nada novo
  await page.getByRole('button', { name: 'Importar extrato' }).first().click()
  m = dialog(page, 'Importar extrato')
  await m.getByLabel('Arquivo do extrato').setInputFiles(OFX_FILE())
  await expect(m.getByText('4 já importadas')).toBeVisible()
  await expect(m.getByText('0 novas')).toBeVisible()
  await expect(m.getByRole('button', { name: 'Importar', exact: true })).toBeDisabled()
  await m.getByRole('button', { name: 'Cancelar' }).click()

  // ---------- CSV (crédito/débito, formato BR) ----------
  await page.getByRole('button', { name: 'Importar extrato' }).first().click()
  m = dialog(page, 'Importar extrato')
  await m.getByLabel('Arquivo do extrato').setInputFiles(CSV_FILE())
  await expect(m.getByText('Colunas do CSV')).toBeVisible()
  await expect(m.getByRole('radio', { name: 'Crédito / Débito' })).toHaveAttribute('aria-checked', 'true')
  await expect(m.getByText('2 novas')).toBeVisible()
  await expect(m.getByText('Créditos R$ 1.234,56 · Débitos -R$ 12,00')).toBeVisible()
  await m.getByRole('button', { name: 'Importar 2 linhas' }).click()
  await expect(toast(page, '2 linhas importadas.')).toBeVisible()
  await page.getByRole('button', { name: 'Importar extrato' }).first().click()
  m = dialog(page, 'Importar extrato')
  await m.getByLabel('Arquivo do extrato').setInputFiles(CSV_FILE())
  await expect(m.getByText('2 já importadas')).toBeVisible()
  await expect(m.getByRole('button', { name: 'Importar', exact: true })).toBeDisabled()
  await m.getByRole('button', { name: 'Cancelar' }).click()
  const { count } = await api.from('bank_statement_lines').select('*', { count: 'exact', head: true })
  expect(count).toBe(6)
  await expectCard(card(page, 'Banco A'), 'R$ 13.000,00', 'R$ 12.876,66', 'R$ 123,34')

  // ---------- sugestão + conciliar + desfazer ----------
  const pag = lineRow(page, 'PAG FORNECEDOR X')
  await expect(pag).toContainText('Sugestão exata')
  await expect(pag).toContainText('Conta a pagar')
  await expect(pag).toContainText('Cimento · Fornecedor X')
  await page.getByRole('button', { name: 'Conciliar: PAG FORNECEDOR X' }).click()
  await expect(toast(page, 'Linha conciliada.')).toBeVisible()
  await expect(pag).toHaveCount(0) // saiu de "Pendentes"
  // o pagamento sem conta passou a ser da conta A → saldo do sistema cai 1.500
  expect((await api.from('accounts_payable').select('bank_account_id').eq('id', payable).single()).data!.bank_account_id).toBe(bankA)
  await expectCard(card(page, 'Banco A'), 'R$ 11.500,00', 'R$ 12.876,66', '-R$ 1.376,66')
  await page.getByRole('radio', { name: /Conciliadas/ }).click()
  await expect(pag).toContainText('Conciliado')
  await expect(pag).toContainText('Conta a pagar: Cimento · Fornecedor X')
  await page.getByRole('button', { name: 'Desfazer: PAG FORNECEDOR X' }).click()
  await expect(toast(page, 'Conciliação desfeita.')).toBeVisible()
  await page.getByRole('radio', { name: /Pendentes/ }).click()
  await expect(pag).toContainText('Pendente')

  // ---------- conciliar automaticamente (valor e data exatos) ----------
  await page.getByRole('button', { name: 'Conciliar automaticamente (2)' }).click()
  await expect(toast(page, '2 linhas conciliadas automaticamente.')).toBeVisible()
  await expect(lineRow(page, 'PIX RECEBIDO CLIENTE Z')).toHaveCount(0)
  const st = await api.from('bank_statement_lines').select('fitid,status,matched_kind,matched_id').in('fitid', ['T0001', 'T0002']).order('fitid')
  expect(st.data).toEqual([
    { fitid: 'T0001', status: 'conciliado', matched_kind: 'payable', matched_id: payable },
    { fitid: 'T0002', status: 'conciliado', matched_kind: 'receivable', matched_id: receivable },
  ])

  // ---------- criar lançamento avulso a partir da linha (com fornecedor) ----------
  await lineRow(page, 'TARIFA PACOTE').getByRole('button', { name: 'Criar lançamento a partir da linha' }).click()
  const cl = dialog(page, 'Criar lançamento')
  await expect(cl).toContainText('-R$ 45,90')
  await cl.getByRole('button', { name: /Lançamento avulso de saída/ }).click()
  const tx = dialog(page, 'Novo lançamento avulso')
  await expect(tx.getByLabel('Descrição')).toHaveValue('TARIFA PACOTE')
  await expect(tx.getByLabel('Valor')).toHaveValue('45,90')
  await expect(tx.getByRole('button', { name: 'Entrada' })).toBeDisabled()
  await tx.getByRole('combobox', { name: 'Fornecedor' }).fill('Banco Itaú S.A.')
  await tx.getByLabel('Subcategoria').selectOption({ label: 'Tarifas Bancárias' })
  await expect(tx.getByLabel('Categoria', { exact: true })).toHaveValue(/.+/)
  await tx.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(toast(page, 'Lançamento criado.')).toBeVisible()
  await expect(lineRow(page, 'TARIFA PACOTE')).toHaveCount(0)
  const t = await api.from('cash_transactions').select('type,amount,supplier,subcategory,bank_account_id,transaction_date').single()
  expect(t.data).toEqual({ type: 'saida', amount: 45.9, supplier: 'Banco Itaú S.A.', subcategory: 'Tarifas Bancárias', bank_account_id: bankA, transaction_date: d(-2) })

  // ---------- ignorar ----------
  await lineRow(page, 'PIX NAO IDENTIFICADO').getByRole('button', { name: 'Ignorar' }).click()
  await expect(toast(page, 'Linha ignorada.')).toBeVisible()
  await page.getByRole('radio', { name: /Ignoradas/ }).click()
  await expect(lineRow(page, 'PIX NAO IDENTIFICADO')).toContainText('Ignorado')
  await expect(page.getByRole('radio', { name: /Pendentes/ })).toContainText('2')
  // sistema: 10.000 + 3.000 − 1.500 − 45,90 = 11.454,10
  await expectCard(card(page, 'Banco A'), 'R$ 11.454,10', 'R$ 12.876,66', '-R$ 1.422,56')

  // ---------- transferência entre contas ----------
  await page.getByRole('tab', { name: 'Transferências entre contas' }).click()
  await expect(page.getByText('Nenhuma transferência registrada')).toBeVisible()
  await page.getByRole('button', { name: 'Nova transferência' }).click()
  const tr = dialog(page, 'Nova transferência')
  await tr.getByRole('combobox', { name: /Conta de origem/ }).selectOption({ label: 'Banco A' })
  await tr.getByRole('combobox', { name: /Conta de destino/ }).selectOption({ label: 'Banco B' })
  await tr.getByLabel('Valor').fill('1.000,00')
  await tr.getByRole('button', { name: /Registrar|Cadastrar|Salvar/ }).click()
  await expect(toast(page, 'Transferência registrada.')).toBeVisible()
  await expect(page.getByRole('table', { name: 'Transferências entre contas' }).locator('tbody tr')).toHaveCount(1)
  const { data: trs } = await api.from('bank_transfers').select('from_account_id,to_account_id,amount')
  expect(trs).toEqual([{ from_account_id: bankA, to_account_id: bankB, amount: 1000 }])
  await expectCard(card(page, 'Banco A'), 'R$ 10.454,10', 'R$ 12.876,66', '-R$ 2.422,56')
  await expectCard(card(page, 'Banco B'), 'R$ 6.000,00', 'R$ 5.000,00', 'R$ 1.000,00')

  expect(await balances()).toEqual({
    'Banco A': { sis: 10454.1, ext: 12876.66, dif: -2422.56, pend: 2 },
    'Banco B': { sis: 6000, ext: 5000, dif: 1000, pend: 0 },
  })
  // a transferência não entra no fluxo de caixa consolidado nem na DRE
  const flow = await api.rpc('rpc_cash_flow', { p_start: d(-30), p_end: today })
  expect(flow.error).toBeNull()
  const tot = flow.data!.reduce((a: { e: number; s: number }, r: { entradas: number; saidas: number }) => ({ e: a.e + n(r.entradas), s: a.s + n(r.saidas) }), { e: 0, s: 0 })
  expect(tot).toEqual({ e: 3000, s: 1545.9 })
  expect(await mainText(page)).not.toContain('NaN')
})
