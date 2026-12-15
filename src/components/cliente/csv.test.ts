import { describe, expect, it } from 'vitest'
import { buildCsv, csvField } from './csv'
import { formatDocument, formatPhone, isValidDocumentLength, matchesSearch } from './utils'

describe('csv', () => {
  it('formata números em pt-BR e escapa campos', () => {
    expect(csvField(1234.5)).toBe('1.234,50')
    expect(csvField('a;b')).toBe('"a;b"')
    expect(csvField('diz "oi"')).toBe('"diz ""oi"""')
    expect(csvField(null)).toBe('')
  })
  it('neutraliza fórmulas em textos (CSV injection) sem afetar números negativos', () => {
    expect(csvField('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`)
    expect(csvField('+5511999')).toBe("'+5511999")
    expect(csvField('-cmd')).toBe("'-cmd")
    expect(csvField('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(csvField(-10)).toBe('-10,00')
    expect(csvField('Cimento')).toBe('Cimento')
  })
  it('gera CSV com BOM, ; e CRLF', () => {
    const csv = buildCsv(['Data', 'Valor'], [['01/02/2026', -10]])
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toBe('﻿Data;Valor\r\n01/02/2026;-10,00\r\n')
  })
})

describe('utils de cliente', () => {
  it('busca sem acento', () => {
    expect(matchesSearch('jose obra', 'José da Silva', 'Obra Centro')).toBe(true)
    expect(matchesSearch('maria', 'José')).toBe(false)
  })
  it('máscaras de documento e telefone', () => {
    expect(formatDocument('12345678901')).toBe('123.456.789-01')
    expect(formatDocument('12345678000199')).toBe('12.345.678/0001-99')
    expect(formatPhone('11987654321')).toBe('(11) 98765-4321')
    expect(isValidDocumentLength('123.456.789-01')).toBe(true)
    expect(isValidDocumentLength('123')).toBe(false)
  })
})

describe('durationLabel', async () => {
  const { durationLabel } = await import('./utils')
  it('formata a duração da obra', () => {
    expect(durationLabel('2025-01-01', '2025-01-31')).toBe('30 dias')
    expect(durationLabel('2025-01-01', '2025-09-13')).toBe('8 meses e 12 dias')
    expect(durationLabel('2024-01-10', '2025-03-10')).toBe('1 ano e 2 meses')
    expect(durationLabel('2025-02-01', '2025-01-01')).toBeNull()
    expect(durationLabel(null, '2025-01-01')).toBeNull()
  })
})
