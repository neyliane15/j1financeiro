import { describe, expect, it } from 'vitest'
import { defaultPeriod, matchPreset, periodBounds, presetPeriod } from './usePeriod'

const today = new Date(2026, 11, 8) // 08/12/2026

describe('usePeriod helpers', () => {
  it('default = últimos 6 meses', () => {
    expect(defaultPeriod(today)).toEqual({ inicio: '2026-07', fim: '2026-12' })
  })
  it('presets', () => {
    expect(presetPeriod('1M', today)).toEqual({ inicio: '2026-12', fim: '2026-12' })
    expect(presetPeriod('3M', today)).toEqual({ inicio: '2026-10', fim: '2026-12' })
    expect(presetPeriod('1A', today)).toEqual({ inicio: '2026-01', fim: '2026-12' })
    expect(matchPreset({ inicio: '2026-10', fim: '2026-12' }, today)).toBe('3M')
    expect(matchPreset({ inicio: '2026-02', fim: '2026-04' }, today)).toBeNull()
  })
  it('bounds', () => {
    expect(periodBounds({ inicio: '2026-01', fim: '2026-02' })).toEqual({
      start: '2026-01-01',
      end: '2026-02-28',
      months: ['2026-01', '2026-02'],
    })
  })
})
