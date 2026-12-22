import { describe, expect, it } from 'vitest'
import { dataCurta, dataInicio, totaisRelatorio } from './relatorioCaixa'

describe('relatório do caixa', () => {
  it('datas no formato da planilha', () => {
    expect(dataCurta('2026-10-08')).toBe('8-out-26')
    expect(dataCurta('2026-12-22')).toBe('22-dez-26')
    expect(dataInicio('2026-10-12')).toBe('12/10/26')
    expect(dataCurta(null)).toBe('')
  })
  it('totais de crédito, débito e saldo', () => {
    const e = (entrada: number, saida: number) => ({
      entry_date: '2026-10-08', supplier: null, category: '', subcategory: null, description: null,
      payment_method: null, entrada, saida, caixa: 0, notes: null,
    })
    expect(totaisRelatorio([e(0, 60), e(5000, 0), e(0, 141.98)])).toEqual({ credito: 5000, debito: 201.98, saldo: 4798.02 })
  })
})
