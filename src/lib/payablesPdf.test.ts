import { describe, expect, it } from 'vitest'
import { summarize, weekOf, weekdayLabel } from './payablesPdf'

describe('weekOf', () => {
  it('vai de segunda a domingo', () => {
    expect(weekOf('2026-12-22')).toEqual({ start: '2026-12-21', end: '2026-12-27' }) // terça
    expect(weekOf('2026-12-21')).toEqual({ start: '2026-12-21', end: '2026-12-27' }) // segunda
    expect(weekOf('2026-12-27')).toEqual({ start: '2026-12-21', end: '2026-12-27' }) // domingo
    expect(weekOf('2027-01-01')).toEqual({ start: '2026-12-28', end: '2027-01-03' }) // virada do ano
  })
  it('nome do dia', () => {
    expect(weekdayLabel('2026-12-25')).toBe('sexta')
  })
})

describe('summarize', () => {
  it('soma total, pago, a pagar e vencido', () => {
    const base = { description: 'x', party: '', category: '', payment: '', due_date: '2026-12-21', paid_date: null, paid_amount: null }
    expect(
      summarize([
        { ...base, amount: 100, status: 'pago', paid_amount: 95 },
        { ...base, amount: 50.1, status: 'pendente' },
        { ...base, amount: 20.2, status: 'vencido' },
      ]),
    ).toEqual({ total: 170.3, pago: 95, aberto: 70.3, vencido: 20.2, count: 3 })
  })
})
