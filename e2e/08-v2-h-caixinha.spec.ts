import writeXlsxFile from 'write-excel-file/node'
import { readSheet } from 'read-excel-file/node'
import { readFileSync } from 'node:fs'
import { test, expect, loginAs, dialog, toast, rowCells, createCompany, signedClient, DEMO_EMAIL, DEMO_PASSWORD, type TestCompany } from './fixtures'
import { CL_BRJ, br, todayBR } from './v2-helpers'
import type { Page } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'

/** Caixinha do cliente no formato da planilha RESUMO DE CAIXA DE OBRA (CONTRATO_V2 §6). */
const COLS = ['Data', 'Favorecido (Fornecedor)', 'Categoria', 'Sub-categoria', 'Descrição', 'Pgto', 'Crédito', 'Débito', 'Saldo', 'Ações']
// coluna SALDO da planilha CAMBOINHAS (seed): 45.000,00 … 14.993,59 (+ SUPERVISÃO DE OBRA 1/15 de 4.500,00)
const SALDOS = [
  '45.000,00', '41.000,00', '25.195,20', '22.448,46', '16.726,26', '14.766,26', '14.276,16', '13.406,58',
  '10.556,58', '9.756,58', '29.756,58', '29.693,59', '24.743,59', '23.993,59', '14.993,59', '10.493,59',
].map((v) => `R$ ${v}`)

const table = (page: Page) => page.getByRole('table', { name: 'Lançamentos do caixa' })

test('obra CAMBOINHAS: cabeçalho da planilha, colunas e SALDO idênticos à planilha', async ({ page }) => {
  await loginAs(page, DEMO_EMAIL, DEMO_PASSWORD, /\/empresa$/)
  await page.goto(`/cliente/${CL_BRJ}/caixa`)
  const head = page.locator('main dl').first()
  await expect(head).toContainText('BRJ PARTICIPAÇÕES LTDA')
  const h = (await head.innerText()).replace(/\s+/g, ' ')
  expect(h).toContain('CLIENTE BRJ PARTICIPAÇÕES LTDA OBRA CAMBOINHAS INÍCIO 17/11/2025 CAIXA Nº 001')
  expect(h).toContain(`DATA ${br(todayBR())} STATUS Ativo`)
  await expect(page.getByText('RESUMO DE CAIXA DE OBRA')).toBeVisible()

  await expect(table(page).getByRole('columnheader')).toHaveText(COLS)
  const rows = table(page).locator('tbody tr')
  await expect(rows).toHaveCount(16)
  const saldos = await table(page).locator('tbody tr td:nth-child(9)').allInnerTexts()
  expect(saldos.map((s) => s.replace(/\u00a0/g, ' ').trim())).toEqual(SALDOS)
  expect((await rowCells(rows.nth(0))).slice(0, 9)).toEqual([
    '17/11/2025', 'J1 ENGENHARIA', 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'PIX', 'R$ 45.000,00', '—', 'R$ 45.000,00',
  ])
  expect((await rowCells(rows.nth(2))).slice(0, 9)).toEqual([
    '19/11/2025', 'SILFERRO', 'MATERIAL', 'FERRO', 'FERRO / ARAME / PREGOS', 'PIX', '—', 'R$ 15.804,80', 'R$ 25.195,20',
  ])
  expect((await rowCells(rows.nth(14))).slice(0, 9)).toEqual([
    '05/12/2025', 'J1 ENGENHARIA', 'CRÉDITO', 'ADM DE OBRA', 'PARCELA 1/15', 'PIX', '—', 'R$ 9.000,00', 'R$ 14.993,59',
  ])
  await expect(table(page).locator('tfoot')).toContainText('R$ 65.000,00')
  await expect(table(page).locator('tfoot')).toContainText('R$ 54.506,41')
  await expect(table(page).locator('tfoot')).toContainText('R$ 10.493,59')
})

let co: TestCompany
let api: SupabaseClient
let clientId = ''
test.describe('importar / exportar / orçamento', () => {
  test.beforeAll(async () => {
    co = await createCompany(`Caixinha ${Date.now()}`)
    api = (await signedClient(co.email, co.password)).client
    const c = await api.from('clients').insert({ name: 'Cliente Planilha', obra_name: 'ITACOATIARA', cash_number: '002', start_date: '2026-01-05' }).select('id').single()
    expect(c.error).toBeNull()
    clientId = c.data!.id
    await api.from('parties').insert({ type: 'fornecedor', name: 'SILFERRO' })
  })

  test('importa .xlsx (com título acima do cabeçalho) e .csv; exporta .xlsx e relê; orçamento comprado reflete na caixinha', async ({ page }) => {
    await loginAs(page, co.email, co.password, /\/empresa$/)
    await page.goto(`/cliente/${clientId}/caixa`)
    await expect(page.getByText('Nenhum lançamento')).toBeVisible()

    // ---------- .xlsx gerado com write-excel-file ----------
    const money = (v: number) => ({ value: v, type: Number, format: '#,##0.00' })
    const xlsx = await writeXlsxFile([
      [{ value: 'RESUMO DE CAIXA DE OBRA', fontWeight: 'bold' }],
      ['CLIENTE:', 'Cliente Planilha', null, 'OBRA:', 'ITACOATIARA'],
      ['OBRA:', 'ITACOATIARA', null, 'CAIXA Nº:', '002'],
      [],
      ['DATA', 'FAVORECIDO', 'CATEGORIA', 'SUB-CATEGORIA', 'DESCRIÇÃO', 'PGTº', 'CRÉDITO', 'DÉBITO', 'SALDO'],
      [{ value: new Date(Date.UTC(2026, 0, 5)), type: Date, format: 'dd/mm/yyyy' }, 'J1 ENGENHARIA', 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'PIX', money(30000), null, money(30000)],
      ['06/01/2026', 'SILFERRO', 'MATERIAL', 'FERRO', 'FERRO / ARAME', 'pix', null, money(4321.5), money(25678.5)],
      ['07/01/2026', 'MARRUAN', 'MATERIAL', 'MADEIRA', 'TABUA', 'BOLETO', null, money(1000), money(24678.5)],
      [null, null, null, null, 'TOTAL', null, money(30000), money(5321.5), money(24678.5)],
    ]).toBuffer()
    await page.getByRole('button', { name: 'Importar planilha' }).first().click()
    let d = dialog(page, 'Importar planilha')
    await d.getByLabel('Arquivo da planilha').setInputFiles({ name: 'caixa-itacoatiara.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx })
    const prev = d.getByRole('table', { name: 'Pré-visualização da importação' })
    await expect(prev.locator('tbody tr')).toHaveCount(3)
    await expect(d).toContainText(/Válidos\s*3/)
    await expect(d).toContainText(/Com erro\s*0/)
    await expect(d).toContainText(/Créditos\s*R\$\s*30\.000,00/)
    await expect(d).toContainText(/Débitos\s*R\$\s*5\.321,50/)
    // saídas da planilha vão para o Orçamento como COMPRADO (e abatem o caixa)
    await expect(d.getByTestId('destino-importacao')).toHaveText(
      '1 entrada(s) vão para o caixa e 2 saída(s) vão para o Orçamento como itens comprados (e abatem o caixa).',
    )
    await d.getByRole('button', { name: 'Importar 3 lançamento(s)' }).click()
    await expect(toast(page, '1 entrada(s) no caixa e 2 saída(s) no Orçamento (comprado) importada(s).')).toBeVisible()
    await expect(d).toBeHidden()
    await expect(table(page).locator('tbody tr')).toHaveCount(3)
    expect((await rowCells(table(page).locator('tbody tr').nth(1))).slice(0, 9)).toEqual([
      '06/01/2026', 'SILFERRO', 'MATERIAL', 'FERRO', 'Orçamento: FERRO / ARAME Orçamento', 'PIX', '—', 'R$ 4.321,50', 'R$ 25.678,50',
    ])
    // virou item comprado do Orçamento; favorecido igual a um cadastro é vinculado
    const { data: e1 } = await api.from('budget_items').select('status,total,subcategory,payment_method,party_id').eq('description', 'FERRO / ARAME').single()
    expect(e1).toMatchObject({ status: 'comprado', total: 4321.5, subcategory: 'FERRO', payment_method: 'PIX' })
    expect(e1!.party_id).not.toBeNull()
    expect((await api.from('client_cash_entries').select('id').eq('client_id', clientId).is('budget_item_id', null)).data).toHaveLength(1)

    // ---------- .csv (sem coluna DATA: usa a data informada) ----------
    const csv = '﻿RESUMO DE CAIXA DE OBRA\r\nCLIENTE:;Cliente Planilha\r\n\r\nFAVORECIDO;CATEGORIA;SUB-CATEGORIA;DESCRIÇÃO;PGTº;CRÉDITO;DÉBITO\r\n' +
      'FABIO MINERAIS;MATERIAL;BRUTO;AREIA / BRITA;PIX;;1.960,00\r\nJ1 ENGENHARIA;CRÉDITO;CAIXA;CAIXA DE OBRA;PIX;5.000,00;\r\n'
    await page.getByRole('button', { name: 'Importar planilha' }).first().click()
    d = dialog(page, 'Importar planilha')
    await d.getByLabel('Data dos lançamentos').fill('2026-01-10')
    await d.getByLabel('Arquivo da planilha').setInputFiles({ name: 'caixa.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(d.getByText('A planilha não tem coluna DATA')).toBeVisible()
    await d.getByRole('button', { name: 'Importar 2 lançamento(s)' }).click()
    await expect(toast(page, '1 entrada(s) no caixa e 1 saída(s) no Orçamento (comprado) importada(s).')).toBeVisible()
    await expect(table(page).locator('tbody tr')).toHaveCount(5)
    await expect(table(page).locator('tbody tr').nth(3)).toContainText('10/01/2026')
    await expect(table(page).locator('tfoot')).toContainText('R$ 27.718,50')

    // ---------- orçamento comprado (fornecedor/subcategoria/pgto) reflete na caixinha ----------
    await page.goto(`/cliente/${clientId}/orcamento`)
    await page.getByRole('button', { name: 'Novo item' }).first().click()
    const b = dialog(page, 'Novo item do orçamento')
    await b.getByRole('radio', { name: 'Comprado' }).click()
    await b.getByLabel('Item / descrição').fill('Vergalhão 10mm')
    await b.getByLabel('Data').fill('2026-01-12')
    await b.getByRole('combobox', { name: /^Categoria/ }).fill('MATERIAL')
    await b.getByLabel('Sub-categoria').fill('FERRO')
    await b.getByRole('combobox', { name: 'Forma de pagamento' }).selectOption('Boleto')
    await b.getByRole('combobox', { name: 'Fornecedor' }).fill('SILF')
    await b.getByRole('option', { name: /SILFERRO/ }).click()
    await b.getByLabel(/^Valor/).fill('524,00')
    await b.getByRole('button', { name: 'Adicionar item' }).click()
    await expect(toast(page, 'Item registrado e abatido no caixa da obra.')).toBeVisible()
    await page.goto(`/cliente/${clientId}/caixa`)
    await expect(table(page).locator('tbody tr')).toHaveCount(6)
    const last = table(page).locator('tbody tr').nth(5)
    expect((await rowCells(last)).slice(0, 9)).toEqual([
      '12/01/2026', 'SILFERRO', 'MATERIAL', 'FERRO', 'Orçamento: Vergalhão 10mm Orçamento', 'Boleto', '—', 'R$ 524,00', 'R$ 27.194,50',
    ])

    // ---------- exportar .xlsx e reler ----------
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar Excel' }).click()])
    expect(download.suggestedFilename()).toBe(`prumo-caixa-cliente-planilha-${todayBR()}.xlsx`)
    const rows = (await readSheet(readFileSync((await download.path())!))) as unknown[][]
    expect(rows[0][0]).toBe('RESUMO DE CAIXA DE OBRA')
    expect(rows[1]).toEqual(expect.arrayContaining(['CLIENTE:', 'Cliente Planilha', 'OBRA:', 'ITACOATIARA']))
    expect(rows[2]).toEqual(expect.arrayContaining(['CAIXA Nº:', '002', 'STATUS:', 'Ativo']))
    const hi = rows.findIndex((r) => r[0] === 'DATA')
    expect(rows[hi]).toEqual(['DATA', 'FAVORECIDO', 'CATEGORIA', 'SUB-CATEGORIA', 'DESCRIÇÃO', 'PGTº', 'CRÉDITO', 'DÉBITO', 'SALDO', 'OBSERVAÇÃO'])
    const body = rows.slice(hi + 1)
    expect(body).toHaveLength(7) // 6 lançamentos + TOTAL
    expect(body[0]).toEqual(['05/01/2026', 'J1 ENGENHARIA', 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'PIX', 30000, null, 30000, null])
    expect(body[5]).toEqual(['12/01/2026', 'SILFERRO', 'MATERIAL', 'FERRO', 'Orçamento: Vergalhão 10mm', 'Boleto', null, 524, 27194.5, null])
    expect(body[6].slice(4, 9)).toEqual(['TOTAL', null, 35000, 7805.5, 27194.5])

    // o arquivo exportado pode ser reimportado (ida e volta): a prévia reconhece as 6 linhas
    await page.getByRole('button', { name: 'Importar planilha' }).first().click()
    d = dialog(page, 'Importar planilha')
    await d.getByLabel('Arquivo da planilha').setInputFiles((await download.path())!)
    await expect(d).toContainText(/Válidos\s*6/)
    await d.getByRole('button', { name: 'Cancelar' }).click()

    // ---------- planilha "do mundo real": 2 abas, células mescladas, cabeçalho em 2 linhas, valores como texto ----------
    const real = await writeXlsxFile([
      { sheet: 'Resumo', data: [['Obra Itacoatiara — resumo geral'], ['Gerado à mão']] },
      {
        sheet: 'Caixa',
        data: [
          [{ value: 'RESUMO DE CAIXA DE OBRA', columnSpan: 9 }, null, null, null, null, null, null, null, null],
          ['CLIENTE:', 'Cliente Planilha'],
          [],
          [
            { value: 'DATA', rowSpan: 2 }, { value: 'FAVORECIDO', rowSpan: 2 }, { value: 'CATEGORIA', rowSpan: 2 },
            { value: 'SUB-CATEGORIA', rowSpan: 2 }, { value: 'DESCRIÇÃO', rowSpan: 2 }, { value: 'PGTº', rowSpan: 2 },
            { value: 'VALOR', columnSpan: 2 }, null, { value: 'SALDO', rowSpan: 2 },
          ],
          [null, null, null, null, null, null, 'CRÉDITO', 'DÉBITO', null],
          ['15/01/2026', 'J1 ENGENHARIA', 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'PIX', 'R$ 45.000,00', null, '45.000,00'],
          [],
          ['16/01/2026', 'LOJA DO CIMENTO', 'MATERIAL', 'BRUTO', 'CIMENTO', 'Boleto', null, '1.234,56', '43.765,44'],
          [{ value: 'TOTAL', columnSpan: 6 }, null, null, null, null, null, '45.000,00', '1.234,56', '43.765,44'],
          [null, null, null, null, null, null, 45000, 1234.56, 43765.44],
        ],
      },
    ]).toBuffer()
    await page.getByRole('button', { name: 'Importar planilha' }).first().click()
    d = dialog(page, 'Importar planilha')
    await d.getByLabel('Arquivo da planilha').setInputFiles({ name: 'caixa-real.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: real })
    await expect(prev.locator('tbody tr')).toHaveCount(2)
    await expect(d).toContainText(/Válidos\s*2/)
    await expect(d).toContainText(/Com erro\s*0/)
    await expect(d).toContainText(/Créditos\s*R\$\s*45\.000,00/)
    await expect(d).toContainText(/Débitos\s*R\$\s*1\.234,56/)
    await expect(prev.locator('tbody tr').nth(1)).toContainText('LOJA DO CIMENTO')
    await expect(prev.locator('tbody tr').nth(1)).toContainText('16/01/2026')
    await d.getByRole('button', { name: 'Cancelar' }).click()
    await expect(d).toBeHidden()
  })
})
