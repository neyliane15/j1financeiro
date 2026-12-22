import writeXlsxFile from 'write-excel-file/node'
import { test, expect, loginAs, dialog, toast, createCompany, signedClient, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Saídas do caixa vão para o Orçamento (comprado):
 * - importação no layout do modelo "RESUMO DE CAIXA DE OBRA";
 * - saídas antigas lançadas direto no caixa: botão "Mover para o Orçamento".
 */
let co: TestCompany
let api: SupabaseClient

test.beforeAll(async () => {
  co = await createCompany(`Saidas Orc ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
})

async function newClient(name: string) {
  const c = await api.from('clients').insert({ name, obra_name: `Obra ${name}`, cash_number: '001' }).select('id').single()
  expect(c.error).toBeNull()
  return c.data!.id as string
}

test('importar planilha no layout do modelo: saídas viram comprados no Orçamento', async ({ page }) => {
  const clientId = await newClient('Cliente Modelo')
  const money = (v: number) => ({ value: v, type: Number, format: '#,##0.00' })
  const d = (y: number, m: number, day: number) => ({ value: new Date(Date.UTC(y, m - 1, day)), type: Date, format: 'd-mmm-yy' })
  const xlsx = await writeXlsxFile([
    [null, null, null, null, 'RESUMO DE CAIXA DE OBRA', null, null, null, 'CAIXA Nº 001'],
    [null, 'CLIENTE: CLIENTE MODELO'],
    [null, 'OBRA: COND. TESTE - 10/101', null, null, null, null, null, 'Data', '22-dez-26'],
    [null, 'INICIO: 12/10/26'],
    ['DATA', 'FAVORECIDO', 'CATEGORIA', 'SUB-CATEGORIA', 'DESCRIÇÃO', 'PGTº', 'CRÉDITO', 'DÉBITO', 'SALDO'],
    [d(2026, 10, 8), 'HENRIQUE CHAVEIRO', 'IMPLANTAÇÃO', 'COPIAS', 'CHAVES', 'PIX', null, money(60), money(60)],
    [d(2026, 10, 16), 'J1 ENGENHARIA', 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'PIX', money(5000), null, money(4940)],
    [d(2026, 10, 28), 'CERAMICA REX', 'MATERIAL', 'BRUTO', 'TIJOLO', 'PIX', null, money(2790), money(2150)],
    [null, null, null, null, null, null, money(5000), money(2850), money(2150)],
  ]).toBuffer()

  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/caixa`)
  await page.getByRole('button', { name: 'Importar planilha' }).first().click()
  const m = dialog(page, 'Importar planilha')
  await m.getByLabel('Arquivo da planilha').setInputFiles({ name: 'modelo.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx })
  await expect(m.getByTestId('destino-importacao')).toContainText('1 entrada(s) vão para o caixa e 2 saída(s) vão para o Orçamento')
  await m.getByRole('button', { name: 'Importar 3 lançamento(s)' }).click()
  await expect(toast(page, '1 entrada(s) no caixa e 2 saída(s) no Orçamento (comprado) importada(s).')).toBeVisible()

  await page.goto(`/cliente/${clientId}/orcamento`)
  await expect(page.getByRole('row', { name: /CHAVES/ })).toContainText('R$ 60,00')
  await expect(page.getByRole('row', { name: /TIJOLO/ })).toContainText('Comprado')
  const { data } = await api.from('budget_items').select('description,status,total').eq('client_id', clientId).order('item_date')
  expect(data).toEqual([
    { description: 'CHAVES', status: 'comprado', total: 60 },
    { description: 'TIJOLO', status: 'comprado', total: 2790 },
  ])
})

test('saídas antigas lançadas direto no caixa: "Mover para o Orçamento"', async ({ page }) => {
  const clientId = await newClient('Cliente Antigo')
  const ins = await api.from('client_cash_entries').insert([
    { client_id: clientId, entry_date: '2026-10-16', type: 'entrada', amount: 5000, category: 'CRÉDITO', description: 'CAIXA DE OBRA' },
    { client_id: clientId, entry_date: '2026-10-08', type: 'saida', amount: 60, category: 'IMPLANTAÇÃO', subcategory: 'COPIAS', description: 'CHAVES', supplier: 'HENRIQUE CHAVEIRO', payment_method: 'PIX' },
    { client_id: clientId, entry_date: '2026-10-28', type: 'saida', amount: 2790, category: 'MATERIAL', subcategory: 'BRUTO', description: 'TIJOLO', supplier: 'CERAMICA REX', payment_method: 'PIX' },
  ])
  expect(ins.error).toBeNull()

  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto(`/cliente/${clientId}/orcamento`)
  await expect(page.getByText('Orçamento vazio')).toBeVisible()
  const banner = page.getByRole('region', { name: 'Saídas fora do Orçamento' })
  await expect(banner).toContainText('2 saída(s) lançada(s) direto no caixa (R$ 2.850,00)')
  await banner.getByRole('button', { name: 'Mover para o Orçamento' }).click()
  await dialog(page, 'Mover saídas para o Orçamento').getByRole('button', { name: 'Mover 2 saída(s)' }).click()
  await expect(toast(page, '2 saída(s) movida(s) para o Orçamento (comprado).')).toBeVisible()
  await expect(banner).toHaveCount(0)
  await expect(page.getByRole('row', { name: /CHAVES/ })).toContainText('HENRIQUE CHAVEIRO')
  await expect(page.getByRole('row', { name: /TIJOLO/ })).toContainText('R$ 2.790,00')

  // caixa: mesmo saldo, saídas agora vêm do Orçamento
  await page.goto(`/cliente/${clientId}/caixa`)
  await expect(page.getByRole('row', { name: /Orçamento: TIJOLO/ })).toContainText('R$ 2.150,00')
  await expect(page.getByRole('region', { name: 'Saídas fora do Orçamento' })).toHaveCount(0)
})
