import { test, expect, loginAs, dialog, toast, createCompany, signedClient, type TestCompany } from './fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Extrato do C6 (CSV com "Título" + "Descrição"): o favorecido do Pix entra na descrição e,
 * ao reimportar, linhas antigas com descrição curta são completadas (sem duplicar).
 */
let co: TestCompany
let api: SupabaseClient

const csv = (header: string, rows: string[]) => ({
  name: 'extrato-c6.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from([header, ...rows].join('\r\n')),
})

test.beforeAll(async () => {
  co = await createCompany(`Extrato C6 ${Date.now()}`)
  api = (await signedClient(co.email, co.password)).client
  const a = await api.from('bank_accounts').insert({ name: 'C6 PJ', bank_name: '336 – C6 Bank' })
  expect(a.error).toBeNull()
})

test('C6: favorecido do Pix na descrição e reimportação completa as linhas antigas', async ({ page }) => {
  await loginAs(page, co.email, co.password, /\/empresa$/)
  await page.goto('/empresa/conciliacao')
  await page.getByRole('listitem', { name: 'Conta C6 PJ' }).click()

  // 1º arquivo: só a coluna genérica (como ficava antes)
  await page.getByRole('button', { name: 'Importar extrato' }).first().click()
  let m = dialog(page, 'Importar extrato')
  await m.getByLabel('Arquivo do extrato').setInputFiles(
    csv('Data Lançamento,Descrição,Entrada(R$),Saída(R$)', ['14/12/2026,TRANSF ENVIADA PIX,0,480.00']),
  )
  await m.getByRole('button', { name: 'Importar 1 linha' }).click()
  await expect(toast(page, '1 linha importada.')).toBeVisible()

  // 2º arquivo do C6 completo: Título traz o favorecido
  await page.getByRole('button', { name: 'Importar extrato' }).first().click()
  m = dialog(page, 'Importar extrato')
  await m.getByLabel('Arquivo do extrato').setInputFiles(
    csv('Data Lançamento,Data Contábil,Título,Descrição,Entrada(R$),Saída(R$),Saldo do Dia(R$)', [
      '14/12/2026,14/12/2026,Pix enviado para MARIA DA SILVA,TRANSF ENVIADA PIX,0,480.00,1000.00',
      '14/12/2026,14/12/2026,Pix recebido de JONE ELIAS DE ANDRADE,Pix recebido de JONE ELIAS DE ANDRADE,1000.00,0,2000.00',
    ]),
  )
  await expect(m.getByText('1 descrição será completada')).toBeVisible()
  await expect(m.getByRole('table', { name: 'Prévia do extrato' })).toContainText('Pix enviado para MARIA DA SILVA - TRANSF ENVIADA PIX')
  await m.getByRole('button', { name: 'Importar 1 linha' }).click()
  await expect(toast(page, '1 linha importada · 1 descrição completada.')).toBeVisible()

  const rows = page.getByRole('table', { name: 'Linhas do extrato' }).locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'Pix enviado para MARIA DA SILVA - TRANSF ENVIADA PIX' })).toHaveCount(1)
  await expect(rows.filter({ hasText: 'Pix recebido de JONE ELIAS DE ANDRADE' })).toHaveCount(1)
})
