import { describe, expect, it } from 'vitest'
import {
  fieldForHeader,
  findHeaderRow,
  normalizeHeader,
  normalizePaymentMethod,
  parseCsvText,
  parseDateCell,
  parseMeta,
  parseMoney,
  parsePlanilha,
} from './planilha'

describe('cabeçalhos', () => {
  it('normaliza acentos, caixa e símbolos', () => {
    expect(normalizeHeader('Sub-Categoria')).toBe('SUBCATEGORIA')
    expect(normalizeHeader('PGTº')).toBe('PGTO')
    expect(normalizeHeader(' Descrição ')).toBe('DESCRICAO')
    expect(normalizeHeader('crédito')).toBe('CREDITO')
  })
  it('reconhece variações', () => {
    expect(fieldForHeader('FAVORECIDO')).toBe('favorecido')
    expect(fieldForHeader('Fornecedor')).toBe('favorecido')
    expect(fieldForHeader('SUB-CATEGORIA')).toBe('subcategoria')
    expect(fieldForHeader('PGTº')).toBe('pgto')
    expect(fieldForHeader('Pgto.')).toBe('pgto')
    expect(fieldForHeader('DÉBITO')).toBe('debito')
    expect(fieldForHeader('Saldo')).toBe('saldo')
    expect(fieldForHeader('RESUMO DE CAIXA DE OBRA')).toBeNull()
  })
  it('acha o cabeçalho abaixo das linhas de título', () => {
    const rows = [
      ['RESUMO DE CAIXA DE OBRA'],
      ['CLIENTE:', 'João'],
      ['OBRA:', 'Cambôinhas'],
      [],
      ['FAVORECIDO', 'CATEGORIA', 'SUB-CATEGORIA', 'DESCRIÇÃO', 'PGTº', 'CRÉDITO', 'DÉBITO', 'SALDO'],
    ]
    const h = findHeaderRow(rows)
    expect(h?.index).toBe(4)
    expect(h?.columns).toEqual({
      favorecido: 0,
      categoria: 1,
      subcategoria: 2,
      descricao: 3,
      pgto: 4,
      credito: 5,
      debito: 6,
      saldo: 7,
    })
  })
})

describe('valores e datas', () => {
  it('parseMoney aceita formatos BR e números', () => {
    expect(parseMoney(1234.5)).toBe(1234.5)
    expect(parseMoney('R$ 1.234,56')).toBe(1234.56)
    expect(parseMoney('1234,5')).toBe(1234.5)
    expect(parseMoney('1.234')).toBe(1234)
    expect(parseMoney('12.5')).toBe(12.5)
    expect(parseMoney('1,234.56')).toBe(1234.56)
    expect(parseMoney('(10,00)')).toBe(-10)
    expect(parseMoney('-R$ 5,00')).toBe(-5)
    expect(parseMoney('-')).toBeNull()
    expect(parseMoney('')).toBeNull()
    expect(parseMoney('abc')).toBeNull()
  })
  it('parseDateCell', () => {
    expect(parseDateCell('05/01/2025')).toBe('2025-01-05')
    expect(parseDateCell('5/1/25')).toBe('2025-01-05')
    expect(parseDateCell('2025-01-05')).toBe('2025-01-05')
    expect(parseDateCell(new Date(Date.UTC(2025, 0, 5)))).toBe('2025-01-05')
    expect(parseDateCell(45662)).toBe('2025-01-05') // serial do Excel
    expect(parseDateCell('31/02/2025')).toBeNull()
    expect(parseDateCell('ontem')).toBeNull()
  })
  it('forma de pagamento', () => {
    expect(normalizePaymentMethod('pix')).toBe('PIX')
    expect(normalizePaymentMethod('TRANSF.')).toBe('Transferência')
    expect(normalizePaymentMethod('boleto')).toBe('Boleto')
    expect(normalizePaymentMethod('Espécie')).toBe('Dinheiro')
    expect(normalizePaymentMethod('Outro meio')).toBe('Outro meio')
  })
})

describe('parsePlanilha', () => {
  const sheet = [
    ['RESUMO DE CAIXA DE OBRA', null, null],
    ['CLIENTE:', 'Maria Souza', null, 'OBRA:', 'Cambôinhas'],
    ['INÍCIO:', new Date(Date.UTC(2025, 0, 2)), null, 'CAIXA Nº:', '001'],
    [],
    ['Favorecido', 'Categoria', 'Sub-categoria', 'Descrição', 'PGTº', 'Crédito', 'Débito', 'Saldo'],
    ['Maria Souza', 'CRÉDITO', 'CAIXA', 'Aporte inicial', 'PIX', 10000, null, 10000],
    ['Casa do Ferro', 'MATERIAL', 'FERRO', 'Vergalhão 10mm', 'boleto', null, '1.500,00', 8500],
    [null, null, null, null, null, null, null, null],
    ['José Pedreiro', 'COLABORADOR', 'MÃO DE OBRA', 'Semana 1', 'Dinheiro', null, 800, 7700],
    ['Sem valor', 'OUTROS', null, 'linha com erro', null, null, null, null],
    ['Duplo', 'OUTROS', null, 'crédito e débito', null, 10, 5, null],
    [null, null, null, 'TOTAL', null, 10000, 2300, 7700],
  ]

  it('detecta título, metadados e lançamentos com saldo calculado', () => {
    const r = parsePlanilha(sheet, { defaultDate: '2025-02-01' })
    expect(r.ok).toBe(true)
    expect(r.headerRow).toBe(4)
    expect(r.meta).toEqual({ cliente: 'Maria Souza', obra: 'Cambôinhas', inicio: '2025-01-02', caixa: '001' })
    expect(r.rows).toHaveLength(5)
    const [a, b, c, d, e] = r.rows
    expect(a).toMatchObject({
      line: 6,
      entry_date: '2025-02-01',
      supplier: 'Maria Souza',
      category: 'CRÉDITO',
      subcategory: 'CAIXA',
      description: 'Aporte inicial',
      payment_method: 'PIX',
      type: 'entrada',
      amount: 10000,
      saldo: 10000,
      errors: [],
    })
    expect(b).toMatchObject({ type: 'saida', amount: 1500, saldo: 8500, payment_method: 'Boleto', subcategory: 'FERRO' })
    expect(c).toMatchObject({ type: 'saida', amount: 800, saldo: 7700, subcategory: 'MÃO DE OBRA' })
    expect(d.errors).toEqual(['Sem valor de crédito ou débito.'])
    expect(e.errors[0]).toMatch(/crédito OU débito/)
    expect(r.totals).toEqual({ credito: 10000, debito: 2300, saldo: 7700 })
    expect(r.skipped).toBe(2) // linha vazia + TOTAL
  })

  it('usa a coluna DATA quando existe e valida datas', () => {
    const rows = [
      ['DATA', 'FAVORECIDO', 'CATEGORIA', 'DESCRIÇÃO', 'CRÉDITO', 'DÉBITO'],
      ['05/01/2025', 'Cliente', 'CRÉDITO', 'Aporte', '1.000,00', ''],
      ['xx', 'Loja', 'MATERIAL', 'Areia', '', '100'],
      ['', 'Loja', '', 'Sem data nem categoria', '', '50'],
    ]
    const r = parsePlanilha(rows, { defaultDate: '2025-03-01', initialBalance: 100 })
    expect(r.rows[0]).toMatchObject({ entry_date: '2025-01-05', amount: 1000, saldo: 1100 })
    expect(r.rows[1].errors).toEqual(['Data inválida: "xx".'])
    expect(r.rows[2]).toMatchObject({ entry_date: '2025-03-01', category: 'OUTROS', saldo: 1050 })
    expect(r.rows[2].warnings[0]).toMatch(/Sem categoria/)
  })

  it('retorna erro se não achar o cabeçalho', () => {
    const r = parsePlanilha([['A', 'B'], [1, 2]], { defaultDate: '2025-01-01' })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/Cabeçalho não encontrado/)
  })

  it('valor negativo no crédito vira débito', () => {
    const r = parsePlanilha(
      [
        ['FAVORECIDO', 'CATEGORIA', 'CRÉDITO', 'DÉBITO'],
        ['Estorno', 'OUTROS', '-50', ''],
      ],
      { defaultDate: '2025-01-01' },
    )
    expect(r.rows[0]).toMatchObject({ type: 'saida', amount: 50, saldo: -50 })
  })
})

describe('CSV', () => {
  it('parseCsvText detecta ; com aspas, BOM e CRLF e remove proteção de fórmula', () => {
    const csv = '﻿RESUMO DE CAIXA DE OBRA\r\nFAVORECIDO;DESCRIÇÃO;CRÉDITO\r\n"Loja; Centro";"diz ""oi""";1.234,56\r\n\'=x;b;c\r\n'
    expect(parseCsvText(csv)).toEqual([
      ['RESUMO DE CAIXA DE OBRA'],
      ['FAVORECIDO', 'DESCRIÇÃO', 'CRÉDITO'],
      ['Loja; Centro', 'diz "oi"', '1.234,56'],
      ['=x', 'b', 'c'],
    ])
  })
  it('detecta vírgula', () => {
    expect(parseCsvText('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })
  it('CSV completo de ponta a ponta', () => {
    const csv = [
      'RESUMO DE CAIXA DE OBRA',
      'CLIENTE:;Ana;;OBRA:;Centro',
      '',
      'DATA;FAVORECIDO;CATEGORIA;SUB-CATEGORIA;DESCRIÇÃO;PGTº;CRÉDITO;DÉBITO;SALDO',
      '10/02/2025;Ana;CRÉDITO;CAIXA;Aporte;PIX;5.000,00;;5.000,00',
      '11/02/2025;Depósito X;MATERIAL;BRUTO;Cimento;Boleto;;350,00;4.650,00',
    ].join('\r\n')
    const r = parsePlanilha(parseCsvText(csv), { defaultDate: '2025-01-01' })
    expect(parseMeta(parseCsvText(csv).slice(0, 3))).toMatchObject({ cliente: 'Ana', obra: 'Centro' })
    expect(r.rows.map((x) => [x.entry_date, x.type, x.amount, x.saldo])).toEqual([
      ['2025-02-10', 'entrada', 5000, 5000],
      ['2025-02-11', 'saida', 350, 4650],
    ])
  })
})

describe('planilhas reais (revisão V2)', () => {
  it('"ITEM" (nº da linha) não rouba a coluna DESCRIÇÃO', () => {
    const rows = [
      ['ITEM', 'FAVORECIDO', 'CATEGORIA', 'DESCRIÇÃO', 'CRÉDITO', 'DÉBITO'],
      [1, 'SILFERRO', 'MATERIAL', 'FERRO / ARAME', '', 'R$ 15.804,80'],
    ]
    const h = findHeaderRow(rows)
    expect(h?.columns.descricao).toBe(3)
    const r = parsePlanilha(rows, { defaultDate: '2026-01-10' })
    expect(r.rows[0]).toMatchObject({ description: 'FERRO / ARAME', supplier: 'SILFERRO', type: 'saida', amount: 15804.8 })
  })

  it('cabeçalho em duas linhas (células mescladas: VALOR → CRÉDITO | DÉBITO)', () => {
    const rows = [
      ['RESUMO DE CAIXA DE OBRA'],
      ['DATA', 'FAVORECIDO', 'CATEGORIA', 'SUB-CATEGORIA', 'DESCRIÇÃO', 'PGTº', 'VALOR', null, 'SALDO'],
      [null, null, null, null, null, null, 'CRÉDITO', 'DÉBITO', null],
      ['17/11/2025', 'J1 ENGENHARIA', 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'PIX', '45.000,00', null, '45.000,00'],
      ['18/11/2025', 'CREA', 'LEGALIZAÇÃO', 'LEGALIZAÇÃO', 'ART', 'PIX', null, 'R$ 4.000,00', '41.000,00'],
    ]
    const h = findHeaderRow(rows)
    expect(h?.index).toBe(2)
    expect(h?.columns).toMatchObject({ data: 0, favorecido: 1, categoria: 2, descricao: 4, credito: 6, debito: 7, saldo: 8 })
    const r = parsePlanilha(rows, { defaultDate: '2026-01-10' })
    expect(r.rows.map((x) => [x.entry_date, x.type, x.amount, x.saldo])).toEqual([
      ['2025-11-17', 'entrada', 45000, 45000],
      ['2025-11-18', 'saida', 4000, 41000],
    ])
  })

  it('ignora linhas vazias, TOTAL (com ou sem rótulo) e valores como texto com "R$"', () => {
    const rows = [
      ['FAVORECIDO', 'CATEGORIA', 'DESCRIÇÃO', 'CRÉDITO', 'DÉBITO', 'SALDO'],
      ['J1', 'CRÉDITO', 'APORTE', 'R$ 45.000,00', '', 'R$ 45.000,00'],
      [null, null, null, null, null, null],
      ['', '', '', '', '', ''],
      ['LOJA', 'MATERIAL', 'CIMENTO', '', '1.234,56', '43.765,44'],
      ['TOTAL', null, null, '45.000,00', '1.234,56', '43.765,44'],
      [null, null, null, 45000, 1234.56, 43765.44],
    ]
    const r = parsePlanilha(rows, { defaultDate: '2026-01-10' })
    expect(r.rows).toHaveLength(2)
    expect(r.rows.every((x) => x.errors.length === 0)).toBe(true)
    expect(r.totals).toEqual({ credito: 45000, debito: 1234.56, saldo: 43765.44 })
    expect(r.skipped).toBe(4)
  })
})
