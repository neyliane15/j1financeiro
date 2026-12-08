import { describe, expect, it } from 'vitest'
import { capFirst, changePct, compactBRL, num, previousPeriod, ratio, sumBy } from './shared'

describe('helpers da empresa', () => {
  it('num converte numeric do PostgREST', () => {
    expect(num('12.5')).toBe(12.5)
    expect(num(null)).toBe(0)
    expect(num('abc')).toBe(0)
  })
  it('sumBy arredonda em centavos', () => {
    expect(sumBy([{ v: 0.1 }, { v: '0.2' }], (r) => r.v)).toBe(0.3)
  })
  it('previousPeriod mantém a quantidade de meses', () => {
    expect(previousPeriod({ inicio: '2026-07', fim: '2026-12' })).toEqual({ inicio: '2026-01', fim: '2026-06' })
    expect(previousPeriod({ inicio: '2026-01', fim: '2026-01' })).toEqual({ inicio: '2025-12', fim: '2025-12' })
  })
  it('changePct e ratio tratam divisão por zero', () => {
    expect(changePct(110, 100)).toBeCloseTo(10)
    expect(changePct(-50, -100)).toBeCloseTo(50)
    expect(changePct(10, 0)).toBeNull()
    // base irrisória (< R$ 100 ou < 1% do atual) e troca de sinal => sem %
    expect(changePct(465_840.8, 1_100)).toBeNull()
    expect(changePct(5_000, 50)).toBeNull()
    expect(changePct(1_000, -500)).toBeNull()
    expect(changePct(-1_000, 500)).toBeNull()
    // base < 10% do atual (variação > 900%) não informa nada: badge oculta
    expect(changePct(50_000, 1_000)).toBeNull()
    expect(changePct(50_000, 5_000)).toBe(900)
    expect(changePct(0, 1_000)).toBe(-100)
    expect(ratio(1, 0)).toBeNull()
  })
  it('compactBRL e capFirst', () => {
    expect(compactBRL(12500)).toBe('12,5 mil')
    expect(compactBRL(-2_000_000)).toBe('−2 mi')
    expect(capFirst('julho de 2026')).toBe('Julho de 2026')
  })
})
