import { describe, expect, it } from 'vitest'
import { generatePassword } from './api'

describe('generatePassword', () => {
  it('gera senha com tamanho e classes de caracteres', () => {
    for (let i = 0; i < 20; i++) {
      const p = generatePassword()
      expect(p).toHaveLength(12)
      expect(p).toMatch(/[A-Z]/)
      expect(p).toMatch(/[a-z]/)
      expect(p).toMatch(/\d/)
      expect(p).toMatch(/[!@#$%&*?]/)
    }
  })
})
