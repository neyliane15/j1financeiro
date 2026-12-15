import { describe, expect, it } from 'vitest'
import { addDaysISO, atrasoLabel, dueInfo } from './due'
import { pickAutoMatches } from './conciliacao/api'
import type { ReconciliationSuggestion } from '@/lib/types'

describe('dueInfo', () => {
  const today = '2026-12-15'
  it('usa os campos da view quando presentes', () => {
    expect(dueInfo({ due_date: '2026-12-01', settled: false, vence_hoje: false, dias_atraso: 14 }, today)).toEqual({
      venceHoje: false,
      diasAtraso: 14,
      proximos7: false,
    })
  })
  it('calcula pela data quando a view não traz os campos', () => {
    expect(dueInfo({ due_date: today, settled: false }, today).venceHoje).toBe(true)
    expect(dueInfo({ due_date: '2026-12-10', settled: false }, today).diasAtraso).toBe(5)
    expect(dueInfo({ due_date: '2026-12-22', settled: false }, today).proximos7).toBe(true)
    expect(dueInfo({ due_date: '2026-12-23', settled: false }, today).proximos7).toBe(false)
    expect(dueInfo({ due_date: '2026-12-16', settled: false }, today).proximos7).toBe(true)
  })
  it('contas liquidadas não alertam', () => {
    expect(dueInfo({ due_date: '2026-12-01', settled: true }, today)).toEqual({ venceHoje: false, diasAtraso: 0, proximos7: false })
  })
  it('helpers', () => {
    expect(addDaysISO('2026-12-30', 3)).toBe('2027-01-02')
    expect(atrasoLabel(1)).toBe('há 1 dia')
    expect(atrasoLabel(5)).toBe('há 5 dias')
  })
})

describe('pickAutoMatches', () => {
  const s = (line_id: string, record_id: string, record_date: string, score: number): ReconciliationSuggestion => ({
    line_id,
    kind: 'payable',
    record_id,
    record_date,
    description: '',
    party: null,
    amount: 10,
    score,
  })
  it('aceita só data exata, sem empate e sem disputa pelo mesmo registro', () => {
    const lines = [
      { id: 'L1', line_date: '2026-12-10', status: 'pendente' },
      { id: 'L2', line_date: '2026-12-10', status: 'pendente' },
      { id: 'L3', line_date: '2026-12-11', status: 'pendente' },
      { id: 'L4', line_date: '2026-12-12', status: 'pendente' },
      { id: 'L5', line_date: '2026-12-13', status: 'pendente' },
      { id: 'L6', line_date: '2026-12-13', status: 'pendente' },
      { id: 'L7', line_date: '2026-12-14', status: 'conciliado' },
    ]
    const by = new Map<string, ReconciliationSuggestion[]>([
      ['L1', [s('L1', 'A', '2026-12-10', 90)]],
      ['L2', [s('L2', 'B', '2026-12-09', 70)]], // data diferente
      ['L3', [s('L3', 'C', '2026-12-11', 80), s('L3', 'D', '2026-12-11', 80)]], // empate
      ['L5', [s('L5', 'E', '2026-12-13', 90)]],
      ['L6', [s('L6', 'E', '2026-12-13', 90)]], // disputa E
      ['L7', [s('L7', 'F', '2026-12-14', 100)]],
    ])
    expect(pickAutoMatches(lines, by)).toEqual([{ lineId: 'L1', kind: 'payable', recordId: 'A' }])
  })
})
