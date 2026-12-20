import { describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { countText, fillPlaceholders, formatDateTime, formatDay, formatFixed, formatNumber } from '../../app/Support/translations'

/**
 * Figures and dates on a German or Dutch page are written the way that
 * language writes them, never as the ISO stamp or English decimal the
 * database and the API carry.
 */
describe('locale formatting', () => {
  it('writes a calendar day the way each language does, without shifting it', () => {
    expect(formatDay('2026-04-15', 'en')).toBe('15 Apr 2026')
    expect(formatDay('2026-04-15', 'de')).toBe('15.04.2026')
    expect(formatDay('2026-04-15', 'nl')).toBe('15 apr 2026')
    // The last day of the year stays in its year in every zone.
    expect(formatDay('2026-12-31', 'de')).toBe('31.12.2026')
  })

  it('gives a recorded time the day it falls on in the app zone', () => {
    const zone = config.app.timezone || 'UTC'
    const stamp = '2026-12-31 23:30:00'
    const expected = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeZone: zone }).format(new Date('2026-12-31T23:30:00Z'))
    expect(formatDay(stamp, 'de')).toBe(expected)
    expect(formatDay('2026-04-15T08:40:00Z', 'nl')).toBe('15 apr 2026')
  })

  it('leaves nothing for a missing date and keeps text it cannot read', () => {
    for (const missing of ['', '  ', null, undefined]) {
      expect(formatDay(missing, 'de')).toBe('')
      expect(formatDateTime(missing, 'de')).toBe('')
    }
    expect(formatDay('soon', 'de')).toBe('soon')
    expect(formatDateTime('soon', 'de')).toBe('soon')
  })

  it('writes a date and time with the month named', () => {
    expect(formatDateTime('2026-04-18T06:40:00Z', 'de')).toMatch(/^18\. April 2026 um \d\d:\d\d$/)
    expect(formatDateTime('2026-04-18T06:40:00Z', 'nl')).toMatch(/^18 april 2026 om \d\d:\d\d$/)
  })

  it('writes a decimal comma in German and Dutch', () => {
    expect(formatNumber(59.55, 'en')).toBe('59.55')
    expect(formatNumber(59.55, 'de')).toBe('59,55')
    expect(formatNumber(59.55, 'nl')).toBe('59,55')
    expect(formatNumber(80_220, 'de')).toBe('80220')
  })

  it('keeps a fixed number of decimals as toFixed does, with the language\'s separator', () => {
    expect(formatFixed(0.2, 2, 'de')).toBe('0,20')
    expect(formatFixed(33.64, 1, 'nl')).toBe('33,6')
    expect(formatFixed(47, 1, 'en')).toBe('47.0')
    expect(formatFixed(25.6, 0, 'de')).toBe('26')
  })

  it('fills a number placeholder the way the language writes it, and text as it is', () => {
    expect(fillPlaceholders('{v} m/s', { v: 1.6 }, 'de')).toBe('1,6 m/s')
    expect(fillPlaceholders('{v} m/s', { v: 1.6 }, 'en')).toBe('1.6 m/s')
    expect(fillPlaceholders('{n} of {total}', { n: 12, total: 2026 }, 'nl')).toBe('12 of 2026')
    expect(fillPlaceholders('{v} ha', { v: '4.34' }, 'de')).toBe('4.34 ha')
    expect(fillPlaceholders('{missing}', {}, 'de')).toBe('{missing}')
    expect(fillPlaceholders('{v}', { v: 0.1 + 0.2 }, 'en')).toBe('0.3')
  })

  it('picks the singular for one and the plural otherwise', () => {
    expect(countText(1, '{count} flight', '{count} flights')).toBe('1 flight')
    expect(countText(0, '{count} flight', '{count} flights')).toBe('0 flights')
    expect(countText(12, '{count} Flug', '{count} Flüge')).toBe('12 Flüge')
  })
})
