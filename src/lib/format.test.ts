import { describe, expect, it, vi } from 'vitest'
import { formatBRL, formatDate, monthLabel, parseISODate, parseNumber, toISODate, todayISO } from './format'

describe('formatBRL', () => {
  it('formata números e strings', () => {
    expect(formatBRL(1234.56)).toBe('R$ 1.234,56')
    expect(formatBRL('1000')).toBe('R$ 1.000,00')
    expect(formatBRL(0)).toBe('R$ 0,00')
    expect(formatBRL(null)).toBe('R$ 0,00')
  })
  it('formata negativos', () => {
    expect(formatBRL(-50)).toMatch(/-\s?R\$ 50,00/)
  })
})

describe('formatDate', () => {
  it('converte yyyy-MM-dd sem bug de fuso', () => {
    expect(formatDate('2026-01-01')).toBe('01/01/2026')
    expect(formatDate('2025-12-31')).toBe('31/12/2025')
  })
  it('retorna vazio para nulo', () => {
    expect(formatDate(null)).toBe('')
    expect(formatDate(undefined)).toBe('')
  })
  it('aceita Date', () => {
    expect(formatDate(new Date(2026, 4, 9))).toBe('09/05/2026')
  })
})

describe('parseISODate / toISODate', () => {
  it('ida e volta mantém o dia', () => {
    const d = parseISODate('2026-03-01')!
    expect(d.getDate()).toBe(1)
    expect(d.getMonth()).toBe(2)
    expect(toISODate(d)).toBe('2026-03-01')
  })
})

describe('parseNumber', () => {
  it('aceita formatos brasileiros', () => {
    expect(parseNumber('1.234,56')).toBe(1234.56)
    expect(parseNumber('1234,56')).toBe(1234.56)
    expect(parseNumber('R$ 1.234,56')).toBe(1234.56)
    expect(parseNumber('1.234')).toBe(1234)
    expect(parseNumber('1.234.567,8')).toBe(1234567.8)
  })
  it('aceita ponto decimal', () => {
    expect(parseNumber('1234.56')).toBe(1234.56)
    expect(parseNumber('1,234.56')).toBe(1234.56)
  })
  it('vazio é zero e lixo é NaN', () => {
    expect(parseNumber('')).toBe(0)
    expect(parseNumber('abc')).toBeNaN()
    expect(parseNumber('-10,5')).toBe(-10.5)
  })
})

describe('monthLabel', () => {
  it('gera rótulo curto', () => {
    expect(monthLabel('2026-01-01')).toBe('jan/26')
    expect(monthLabel('2026-12')).toBe('dez/26')
    expect(monthLabel(new Date(2025, 4, 1))).toBe('mai/25')
  })
})

describe('todayISO (fuso de Brasília)', () => {
  it('usa America/Sao_Paulo, igual a public.today_br()', () => {
    vi.useFakeTimers()
    try {
      // 02:30 UTC de 16/12 = 23:30 de 15/12 em Brasília
      vi.setSystemTime(new Date('2026-12-16T02:30:00Z'))
      expect(todayISO()).toBe('2026-12-15')
      vi.setSystemTime(new Date('2026-12-16T03:30:00Z'))
      expect(todayISO()).toBe('2026-12-16')
    } finally {
      vi.useRealTimers()
    }
  })
})
