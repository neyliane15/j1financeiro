import { readFileSync } from 'node:fs'
import { test, expect, loginAs, dialog, toast, rowCells, createCompany, signedClient, type TestCompany } from './fixtures'
import type { Page } from '@playwright/test'

let co: TestCompany
const CLIENT = 'Obra Residencial E2E'

test.beforeAll(async () => {
  co = await createCompany()
})

async function login(page: Page) {
  await loginAs(page, co.email, co.password, /\/empresa$/)
}

async function addCash(page: Page, type: 'Entrada' | 'Saída', date: string, value: string, category: string, description: string) {
  if (type === 'Saída') {
    // novas saídas só pelo Orçamento; saída manual antiga (de antes da mudança) via API
    const { client } = await signedClient(co.email, co.password)
    const clientId = page.url().match(/\/cliente\/([0-9a-f-]{36})/)![1]
    const { data: c } = await client.from('clients').select('company_id').eq('id', clientId).single()
    const r = await client.from('client_cash_entries').insert({
      company_id: c!.company_id, client_id: clientId, entry_date: date, type: 'saida',
      amount: Number(value) / 100, category, description,
    })
    expect(r.error).toBeNull()
    await page.reload()
    return
  }
  // entrada: só tipo de entrada, valor, data e forma em que foi creditado
  expect(description).toBe('')
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click()
  const d = dialog(page, 'Nova entrada')
  await expect(d.getByRole('radio', { name: 'Saída' })).toHaveCount(0)
  for (const gone of ['Parcelas', 'Descrição', 'Sub-categoria', 'Favorecido']) await expect(d.getByLabel(gone)).toHaveCount(0)
  await d.getByLabel(/^Tipo de entrada/).fill(category)
  await d.getByLabel(/^Valor/).fill(value)
  await d.getByLabel(/^Data/).fill(date)
  await d.getByRole('button', { name: 'Registrar entrada' }).click()
  await expect(toast(page, 'Lançamento registrado.').last()).toBeVisible()
  await expect(d).toBeHidden()
}

/** Linhas da tabela do caixa (sem a coluna de ações). */
async function cashRows(page: Page) {
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Saldo' }) })
  const rows = table.locator('tbody tr')
  const out: string[][] = []
  for (let i = 0; i < (await rows.count()); i++) out.push((await rowCells(rows.nth(i))).slice(0, 9))
  return out
}

test.describe.serial('Cliente: caixa e orçamento', () => {
  let clientUrl = ''

  test('cadastra cliente (obra)', async ({ page }) => {
    await login(page)
    await page.goto('/cliente')
    await expect(page.getByText('Nenhum cliente cadastrado')).toBeVisible()
    await page.getByRole('button', { name: 'Novo cliente' }).first().click()
    const d = dialog(page, 'Novo cliente')
    await expect(d).toContainText('Tipo: Obra')
    await expect(d.getByRole('radiogroup', { name: 'Tipo' })).toHaveCount(0)
    await d.getByRole('button', { name: 'Cadastrar cliente' }).click()
    await expect(d.getByText(/Informe o nome/)).toBeVisible()
    await d.getByLabel(/^Nome do cliente/).fill(CLIENT)
    await d.getByLabel('Endereço da obra').fill('Rua das Flores, 100 - Centro')
    await d.getByLabel('Telefone').fill('11999998888')
    await d.getByRole('button', { name: 'Cadastrar cliente' }).click()
    await expect(toast(page, 'Cliente de obra cadastrado e incluído na Caixa da Obra.')).toBeVisible()
    await expect(page.getByRole('heading', { name: CLIENT })).toBeVisible()
    await page.getByRole('link', { name: 'Caixa', exact: true }).first().click()
    await expect(page).toHaveURL(/\/cliente\/[0-9a-f-]{36}\/caixa$/)
    clientUrl = page.url().replace(/\/caixa$/, '')
  })

  test('lançamentos de entrada/saída e saldo acumulado', async ({ page }) => {
    await login(page)
    await page.goto(`${clientUrl}/caixa`)
    await expect(page.getByRole('heading', { name: 'Caixa da Obra' })).toBeVisible()
    await addCash(page, 'Entrada', '2025-01-05', '1000000', 'Aporte inicial', '')
    await addCash(page, 'Saída', '2025-01-10', '150000', 'Mão de obra', 'Pedreiro')
    await addCash(page, 'Entrada', '2025-01-20', '200000', 'Segundo aporte', '')

    // layout da planilha (V2): Data · Favorecido · Categoria · Sub-categoria · Descrição · Pgto · Crédito · Débito · Saldo
    const headers = await page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Saldo' }) }).locator('thead th').allInnerTexts()
    expect(headers.slice(0, 9).map((h) => h.trim())).toEqual([
      'Data', 'Favorecido (Fornecedor)', 'Categoria', 'Sub-categoria', 'Descrição', 'Pgto', 'Crédito', 'Débito', 'Saldo',
    ])
    await expect.poll(() => cashRows(page)).toEqual([
      ['05/01/2025', '—', 'Aporte inicial', '—', '—', '—', 'R$ 10.000,00', '—', 'R$ 10.000,00'],
      ['10/01/2025', '—', 'Mão de obra', '—', 'Pedreiro', '—', '—', 'R$ 1.500,00', 'R$ 8.500,00'],
      ['20/01/2025', '—', 'Segundo aporte', '—', '—', '—', 'R$ 2.000,00', '—', 'R$ 10.500,00'],
    ])

    // edita a saída manual
    await page.getByRole('row', { name: /Pedreiro/ }).getByRole('button', { name: 'Editar lançamento' }).click()
    const d = dialog(page, 'Editar lançamento')
    await d.getByLabel(/^Valor/).fill('120000')
    await d.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Lançamento atualizado.')).toBeVisible()
    await expect(page.getByRole('row', { name: /Segundo aporte/ })).toContainText('R$ 10.800,00')
  })

  test('orçamento: item comprado abate o caixa; quantidade, status e exclusão sincronizam', async ({ page }) => {
    await login(page)
    await page.goto(`${clientUrl}/orcamento`)
    await expect(page.getByText('Orçamento vazio')).toBeVisible()
    await page.getByRole('button', { name: 'Novo item' }).first().click()
    let d = dialog(page, 'Novo item do orçamento')
    await expect(d.getByRole('radio', { name: 'Comprado' })).toHaveAttribute('aria-checked', 'true')
    await d.getByLabel(/^Item \/ descrição/).fill('Cimento CP-II')
    await d.getByLabel(/^Data/).fill('2025-01-15')
    await expect(d.getByLabel(/^Quantidade/)).toHaveCount(0)
    await d.getByLabel(/^Valor/).fill('35500')
    await d.getByRole('button', { name: 'Adicionar item' }).click()
    await expect(toast(page, 'Item registrado e abatido no caixa da obra.')).toBeVisible()
    const item = page.getByRole('row', { name: /Cimento CP-II/ })
    await expect(item).toContainText('R$ 355,00')
    await expect(item).toContainText('Comprado')

    // caixa: saída com badge, saldo cai, botões bloqueados
    await page.goto(`${clientUrl}/caixa`)
    const budgetRow = page.getByRole('row', { name: /Orçamento: Cimento CP-II/ })
    await expect(budgetRow).toBeVisible()
    expect((await rowCells(budgetRow)).slice(0, 9)).toEqual([
      '15/01/2025', '—', 'MATERIAL', '—', 'Orçamento: Cimento CP-II Orçamento', '—', '—', 'R$ 355,00', 'R$ 8.445,00',
    ])
    await expect(budgetRow.getByRole('link', { name: 'Orçamento' })).toBeVisible()
    await expect(budgetRow.getByRole('button', { name: /Editar lançamento \(bloqueado/ })).toBeDisabled()
    await expect(budgetRow.getByRole('button', { name: /Excluir lançamento \(bloqueado/ })).toBeDisabled()
    await expect(page.getByRole('row', { name: /Segundo aporte/ })).toContainText('R$ 10.445,00')

    // muda o valor => saída atualizada
    await page.goto(`${clientUrl}/orcamento`)
    await page.getByRole('button', { name: 'Editar Cimento CP-II' }).click()
    d = dialog(page, 'Editar item do orçamento')
    await expect(d.getByLabel(/^Valor/)).toHaveValue('355,00')
    await d.getByLabel(/^Valor/).fill('71000')
    await d.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Item atualizado.')).toBeVisible()
    await page.goto(`${clientUrl}/caixa`)
    await expect(page.getByRole('row', { name: /Orçamento: Cimento CP-II/ })).toContainText('R$ 710,00')
    await expect(page.getByRole('row', { name: /Segundo aporte/ })).toContainText('R$ 10.090,00')

    // não existe mais o status "Orçado": só Comprado e Cancelado
    await page.goto(`${clientUrl}/orcamento`)
    await page.getByRole('button', { name: 'Editar Cimento CP-II' }).click()
    d = dialog(page, 'Editar item do orçamento')
    await expect(d.getByRole('radio')).toHaveText(['Comprado', 'Cancelado'])
    await d.getByRole('button', { name: 'Cancelar' }).click()
    await expect(page.getByRole('radio', { name: /Orçado|Pendente/ })).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText('Orçado')

    // cancelado => sai do caixa
    await page.goto(`${clientUrl}/orcamento`)
    await page.getByRole('button', { name: 'Editar Cimento CP-II' }).click()
    d = dialog(page, 'Editar item do orçamento')
    await d.getByRole('radio', { name: 'Cancelado' }).click()
    await d.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Item atualizado.')).toBeVisible()
    await page.goto(`${clientUrl}/caixa`)
    await expect(page.getByRole('row', { name: /Orçamento: Cimento/ })).toHaveCount(0)

    // novo item comprado e exclusão => saída removida
    await page.goto(`${clientUrl}/orcamento`)
    await page.getByRole('button', { name: 'Novo item' }).first().click()
    d = dialog(page, 'Novo item do orçamento')
    await d.getByLabel(/^Item \/ descrição/).fill('Areia média')
    await d.getByLabel(/^Data/).fill('2025-01-25')
    await d.getByLabel(/^Valor/).fill('30000')
    await d.getByRole('button', { name: 'Adicionar item' }).click()
    await expect(toast(page, 'Item registrado e abatido no caixa da obra.')).toBeVisible()
    await page.goto(`${clientUrl}/caixa`)
    await expect(page.getByRole('row', { name: /Orçamento: Areia média/ })).toContainText('R$ 10.500,00')
    await page.goto(`${clientUrl}/orcamento`)
    await page.getByRole('button', { name: 'Excluir Areia média' }).click()
    await dialog(page, 'Excluir item do orçamento').getByRole('button', { name: /Excluir/ }).click()
    await expect(toast(page, 'Item excluído.')).toBeVisible()
    await page.goto(`${clientUrl}/caixa`)
    await expect(page.getByRole('row', { name: /Orçamento: Areia/ })).toHaveCount(0)
    await expect(page.getByRole('row', { name: /Segundo aporte/ })).toContainText('R$ 10.800,00')
  })

  test('backend bloqueia edição direta de saída gerada pelo orçamento', async () => {
    const { client } = await signedClient(co.email, co.password)
    const { data: cl } = await client.from('clients').select('id,company_id').eq('name', CLIENT).single()
    const ins = await client.from('budget_items').insert({ client_id: cl!.id, company_id: cl!.company_id, description: 'Brita', quantity: 1, unit_price: 100, item_date: '2025-01-26' }).select('id').single()
    expect(ins.error).toBeNull()
    const { data: entry } = await client.from('client_cash_entries').select('id').eq('budget_item_id', ins.data!.id).single()
    const upd = await client.from('client_cash_entries').update({ amount: 1 }).eq('id', entry!.id)
    expect(upd.error?.message).toMatch(/não pode ser editado/)
    const del = await client.from('client_cash_entries').delete().eq('id', entry!.id)
    expect(del.error?.message).toMatch(/não pode ser excluído/)
    expect((await client.from('budget_items').delete().eq('id', ins.data!.id)).error).toBeNull()
  })

  test('exporta CSV do caixa e lista de clientes mostra o saldo', async ({ page }) => {
    await login(page)
    await page.goto(`${clientUrl}/caixa`)
    await expect(page.getByRole('row', { name: /Segundo aporte/ })).toBeVisible()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar CSV' }).click()])
    expect(download.suggestedFilename()).toMatch(/^prumo-caixa-obra-residencial-e2e-\d{4}-\d{2}-\d{2}\.csv$/)
    const csv = readFileSync((await download.path())!, 'utf8')
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    // layout da planilha "RESUMO DE CAIXA DE OBRA" (título + cabeçalho + lançamentos + total)
    const lines = csv.slice(1).split('\r\n')
    expect(lines[0]).toBe('RESUMO DE CAIXA DE OBRA')
    expect(lines[1]).toMatch(/^CLIENTE:;Obra Residencial E2E;;OBRA:;/)
    expect(lines.slice(4)).toEqual([
      'DATA;FAVORECIDO;CATEGORIA;SUB-CATEGORIA;DESCRIÇÃO;PGTº;CRÉDITO;DÉBITO;SALDO;OBSERVAÇÃO',
      '05/01/2025;;Aporte inicial;;;;10.000,00;;10.000,00;',
      '10/01/2025;;Mão de obra;;Pedreiro;;;1.200,00;8.800,00;',
      '20/01/2025;;Segundo aporte;;;;2.000,00;;10.800,00;',
      ';;;;TOTAL;;12.000,00;1.200,00;10.800,00;',
      '',
    ])

    await page.goto('/cliente')
    const card = page.getByRole('listitem').filter({ hasText: CLIENT })
    await expect(card).toContainText('R$ 10.800,00')
  })

  test('exclui lançamento manual do caixa', async ({ page }) => {
    await login(page)
    await page.goto(`${clientUrl}/caixa`)
    await page.getByRole('row', { name: /Pedreiro/ }).getByRole('button', { name: 'Excluir lançamento' }).click()
    await dialog(page, 'Excluir lançamento').getByRole('button', { name: /Excluir/ }).click()
    await expect(toast(page, 'Lançamento excluído.')).toBeVisible()
    await expect(page.getByRole('row', { name: /Pedreiro/ })).toHaveCount(0)
    await expect(page.getByRole('row', { name: /Segundo aporte/ })).toContainText('R$ 12.000,00')
  })
})
