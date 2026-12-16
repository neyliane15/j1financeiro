import { describe, expect, it } from 'vitest'
import { addMonthsISO, installmentPlan } from './installments'

describe('installments', () => {
  it('mantém o dia e ajusta o fim do mês', () => {
    expect(addMonthsISO('2025-01-31', 1)).toBe('2025-02-28')
    expect(addMonthsISO('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonthsISO('2025-11-15', 3)).toBe('2026-02-15')
  })
  it('divide o total e a última parcela leva os centavos', () => {
    const p = installmentPlan(100, 3, '2025-01-10')
    expect(p.map((x) => x.amount)).toEqual([33.33, 33.33, 33.34])
    expect(p.map((x) => x.due_date)).toEqual(['2025-01-10', '2025-02-10', '2025-03-10'])
    expect(p.reduce((s, x) => s + x.amount, 0)).toBeCloseTo(100, 2)
  })
})
