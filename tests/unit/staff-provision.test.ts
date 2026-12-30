import { describe, expect, it } from 'bun:test'
import { generateTemporaryPassword } from '../../app/Support/staff-provision'

describe('staff super-admin provisioning helpers', () => {
  it('generates high-entropy temporary passwords meeting every complexity class', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 20; i++) {
      const pw = generateTemporaryPassword(20)
      expect(pw.length).toBe(20)
      expect(/[A-Z]/.test(pw)).toBe(true)
      expect(/[a-z]/.test(pw)).toBe(true)
      expect(/[0-9]/.test(pw)).toBe(true)
      expect(/[^A-Za-z0-9]/.test(pw)).toBe(true)
      // Avoid visually ambiguous characters (0, O, 1, l, I) for sharing with teammates.
      expect(/[0O1lI]/.test(pw)).toBe(false)
      seen.add(pw)
    }
    expect(seen.size).toBe(20)
  })

  it('enforces a minimum length of 16 characters', () => {
    expect(generateTemporaryPassword(8).length).toBe(16)
  })
})
