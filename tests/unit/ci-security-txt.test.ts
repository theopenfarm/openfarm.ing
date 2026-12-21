import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renewedSecurityTxt, RENEW_WITHIN_DAYS, securityTxtExpiry } from '../../.github/scripts/renew-security-txt'

const file = (expires: string) => `Contact: mailto:security@openfarm.ing\nCanonical: https://openfarm.ing/.well-known/security.txt\nExpires: ${expires}\n`
const DAY = 86_400_000

describe('security.txt renewal', () => {
  it('leaves a date more than two months out alone', () => {
    const now = new Date('2027-01-01T12:00:00Z')
    expect(renewedSecurityTxt(file('2027-11-30T23:59:59Z'), now)).toBeNull()
  })

  it('moves a near or passed date to a year out, keeping every other line', () => {
    for (const expires of ['2027-11-30T23:59:59Z', '2027-10-15T00:00:00Z']) {
      const now = new Date(Date.parse(expires) - (RENEW_WITHIN_DAYS - 1) * DAY)
      const renewed = renewedSecurityTxt(file(expires), now)!
      expect(renewed).toBe(file(`${new Date(now.getTime() + 365 * DAY).toISOString().slice(0, 10)}T23:59:59Z`))
      // Within the year RFC 9116 allows, and no longer due for renewal.
      const left = (securityTxtExpiry(renewed)!.getTime() - now.getTime()) / DAY
      expect(left).toBeGreaterThanOrEqual(365)
      expect(left).toBeLessThanOrEqual(366)
      expect(renewedSecurityTxt(renewed, now)).toBeNull()
    }
    expect(renewedSecurityTxt(file('2026-01-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'))).toContain('Expires: 2027-06-01T23:59:59Z')
  })

  it('refuses a file without a date it can read', () => {
    expect(() => renewedSecurityTxt('Contact: mailto:x@y.z\n', new Date())).toThrow('Expires')
  })

  it('reads the shipped file', () => {
    expect(securityTxtExpiry(readFileSync(join(import.meta.dir, '../../public/.well-known/security.txt'), 'utf8'))).not.toBeNull()
  })
})
