import { describe, expect, test } from 'bun:test'
import { isoToWallDay, isoToWallMinute, wallTimeToIso } from '../../app/Support/local-time'

const berlin = 'Europe/Berlin'

describe('a date or time entered on the holding\'s clock', () => {
  test('is read in the holding\'s zone, summer and winter', () => {
    expect(wallTimeToIso('2026-06-01T14:00', undefined, berlin)).toBe('2026-06-01T12:00:00.000Z')
    expect(wallTimeToIso('2026-01-15T14:00', undefined, berlin)).toBe('2026-01-15T13:00:00.000Z')
  })

  test('a day runs to the time asked for, so a permit lasts through its last day', () => {
    expect(wallTimeToIso('2027-12-31', { hour: 23, minute: 59, second: 59 }, berlin)).toBe('2027-12-31T22:59:59.000Z')
    expect(wallTimeToIso('2027-07-31', { hour: 23, minute: 59, second: 59 }, berlin)).toBe('2027-07-31T21:59:59.000Z')
  })

  test('the hours around a clock change keep their own offset', () => {
    expect(wallTimeToIso('2026-03-29T01:30', undefined, berlin)).toBe('2026-03-29T00:30:00.000Z')
    expect(wallTimeToIso('2026-03-29T03:30', undefined, berlin)).toBe('2026-03-29T01:30:00.000Z')
  })

  test('anything that is not a real date is refused', () => {
    for (const value of ['2026-02-30', '2026-13-01', '2026-06-01T25:00', '1 June', '2026-06-01T12:00:00Z'])
      expect(wallTimeToIso(value, undefined, berlin)).toBeNull()
  })

  test('a stored instant goes back into a date or datetime field as the same wall time', () => {
    expect(isoToWallDay('2027-12-31T22:59:59.000Z', berlin)).toBe('2027-12-31')
    expect(isoToWallMinute('2026-06-01T12:00:00.000Z', berlin)).toBe('2026-06-01T14:00')
    expect(isoToWallDay('', berlin)).toBe('')
  })
})
