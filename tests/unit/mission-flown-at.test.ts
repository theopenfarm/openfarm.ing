import { describe, expect, it } from 'bun:test'
import Mission from '../../app/Models/Mission'
import { isUtcInstant } from '../../app/Support/validation-guards'

describe('Mission.flown_at', () => {
  const rule = (Mission as any).getDefinition().attributes.flown_at.validation.rule

  it('takes the UTC instants every writer stores', () => {
    for (const value of ['2026-04-18T06:40:00.000Z', '2026-04-18T06:40:00Z', new Date().toISOString()])
      expect(rule.validate(value).valid, value).toBe(true)
  })

  it('stays optional', () => {
    expect(rule.validate(null).valid).toBe(true)
  })

  it('refuses dates, local times and impossible moments', () => {
    for (const value of ['yesterday', '2026-04-18', '2026-04-18 06:40', '2026-04-18T06:40:00+02:00', '2026-02-30T06:40:00Z'])
      expect(rule.validate(value).valid, value).toBe(false)
  })

  it('agrees with the shared guard', () => {
    expect(isUtcInstant('2026-04-18T06:40:00.123Z')).toBe(true)
    expect(isUtcInstant(20260418)).toBe(false)
  })
})
