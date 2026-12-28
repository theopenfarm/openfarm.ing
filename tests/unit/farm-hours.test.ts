import type { SpecialDay } from '../../app/Support/farms/fields'
import type { FarmPostRecord } from '../../app/Support/farms/profiles'
import { describe, expect, test } from 'bun:test'
import { buildCalendar, farmMoment } from '../../app/Support/farms/calendar'
import { MAX_SPECIAL_DAYS, readProfileSection, readSpecialDays, specialDays } from '../../app/Support/farms/fields'
import { hoursRows, isOpenNow, openingState, openingText, specialRows } from '../../app/Support/farms/hours'
import { nextBreak } from '../../app/Support/farms/samples'
import { farmStructuredDataNodes } from '../../app/Support/structured-data'

const form = (values: Record<string, unknown>) => (key: string) => values[key]
/** Friday 9 to 12 and 14 to 18, Saturday 9 to 13, closed on the others. */
const WEEK: [string, string][][] = [[], [], [], [], [['09:00', '12:00'], ['14:00', '18:00']], [['09:00', '13:00']], []]
const CHRISTMAS: SpecialDay = { from: '2026-12-24', until: '2027-01-06', hours: [], note: 'Christmas' }
const farm = (days: SpecialDay[] = []) => ({ hours: WEEK, specialDays: days })
/** A moment on the farm's clock. */
const at = (date: string, time: string) => farmMoment(date, time)

describe('whether a farm is open, and what comes next', () => {
  test('through a usual week', () => {
    expect(openingState(farm(), at('2026-07-03', '09:00'))).toEqual({ open: true, until: '12:00', next: null })
    expect(openingState(farm(), at('2026-07-03', '12:00'))).toEqual({ open: false, until: '', next: { date: '2026-07-03', time: '14:00', inDays: 0 } })
    expect(openingState(farm(), at('2026-07-03', '18:00'))?.next).toEqual({ date: '2026-07-04', time: '09:00', inDays: 1 })
    expect(openingState(farm(), at('2026-07-04', '13:00'))?.next).toEqual({ date: '2026-07-10', time: '09:00', inDays: 6 })
    expect(isOpenNow(farm(), at('2026-07-03', '17:59'))).toBeTrue()
  })

  test('the time is the farm\'s, in winter and in summer', () => {
    expect(isOpenNow(farm(), new Date('2026-07-03T07:00:00Z'))).toBeTrue()
    expect(isOpenNow(farm(), new Date('2026-12-04T07:00:00Z'))).toBeFalse()
    expect(isOpenNow(farm(), new Date('2026-12-04T08:00:00Z'))).toBeTrue()
  })

  test('a break closes the days in it, and the next opening is after it', () => {
    expect(openingState(farm([CHRISTMAS]), at('2026-12-25', '10:00'))).toEqual({ open: false, until: '', next: { date: '2027-01-08', time: '09:00', inDays: 14 } })
    expect(openingState(farm([CHRISTMAS]), at('2026-12-19', '14:00'))?.next?.date).toBe('2027-01-08')
  })

  test('a special day opens one that is closed otherwise', () => {
    const sunday: SpecialDay = { from: '2026-10-04', until: '2026-10-04', hours: [['10:00', '16:00']], note: 'Harvest' }
    expect(openingState(farm([sunday]), at('2026-10-04', '11:00'))).toEqual({ open: true, until: '16:00', next: null })
    expect(openingState({ hours: null, specialDays: [sunday] }, at('2026-10-04', '11:00'))?.open).toBeTrue()
  })

  test('nothing is claimed about a farm that gave no hours', () => {
    expect(openingState({ hours: null, specialDays: [] }, at('2026-07-03', '10:00'))).toBeNull()
    expect(openingState({ hours: null, specialDays: [CHRISTMAS] }, at('2026-07-03', '10:00'))).toBeNull()
    expect(openingState({ hours: [[], [], [], [], [], [], []], specialDays: [] }, at('2026-07-03', '10:00'))?.next).toBeNull()
  })

  test('in words, in each language', () => {
    const says = (date: string, time: string, locale: 'en' | 'de' | 'nl', days: SpecialDay[] = []) => openingText(openingState(farm(days), at(date, time))!, locale)
    expect(says('2026-07-03', '10:00', 'en')).toBe('Open until 12:00')
    expect(says('2026-07-03', '08:00', 'en')).toBe('Closed, opens at 9:00')
    expect(says('2026-07-03', '19:00', 'de')).toBe('Geschlossen, öffnet morgen um 9:00 Uhr')
    expect(says('2026-07-06', '10:00', 'nl')).toBe('Gesloten, opent weer: vrijdag, 9:00 uur')
    expect(says('2026-12-25', '10:00', 'en', [CHRISTMAS])).toMatch(/^Closed, opens .*8.* at 9:00$/)
    expect(openingText({ open: false, until: '', next: null }, 'en')).toBe('Closed now')
  })

  test('the week as printed shows the days that are coming', () => {
    const rows = hoursRows(farm([CHRISTMAS]), at('2026-12-23', '10:00'), 'en')
    expect(rows.map(row => row.day)[0]).toBe('Monday')
    expect(rows[2]).toMatchObject({ today: true, special: false })
    expect(rows[4]).toMatchObject({ times: '', special: true })
    expect(rows[6], 'closed on Sundays anyway').toMatchObject({ times: '', special: false })
    expect(hoursRows(farm(), at('2026-12-23', '10:00'), 'en')[4]).toMatchObject({ times: '09:00-12:00, 14:00-18:00', special: false })
    expect(hoursRows({ hours: null, specialDays: [] })).toEqual([])
  })

  test('a break is listed until its last day is over', () => {
    expect(specialRows(farm([CHRISTMAS]), at('2027-01-06', '23:00'), 'en')).toHaveLength(1)
    expect(specialRows(farm([CHRISTMAS]), at('2027-01-07', '00:01'), 'en')).toEqual([])
  })
})

describe('special days from the form', () => {
  const now = new Date('2026-12-01T12:00:00Z')

  test('sorted, one day or many, open or closed', () => {
    expect(readSpecialDays(form({ special_0_from: '2026-12-24', special_0_until: '2027-01-06', special_0_note: ' Christmas ', special_3_from: '2026-12-05', special_3_hours: '9-12' }), now)).toEqual([
      { from: '2026-12-05', until: '2026-12-05', hours: [['09:00', '12:00']], note: '' },
      { from: '2026-12-24', until: '2027-01-06', hours: [], note: 'Christmas' },
    ])
    expect(readSpecialDays(form({ special_0_from: '', special_0_hours: '9-12' }), now)).toEqual([])
    expect(readSpecialDays(form({ special_0_from: '2026-11-01' }), now), 'what is over goes').toEqual([])
    expect(readSpecialDays(form({ [`special_${MAX_SPECIAL_DAYS}_from`]: '2026-12-24' }), now)).toEqual([])
  })

  test('what makes no sense is refused', () => {
    for (const bad of [
      { special_0_from: '2026-12-32' },
      { special_0_from: '2026-12-24', special_0_until: '2026-12-23' },
      { special_0_from: '2026-12-24', special_0_until: '2028-12-24' },
      { special_0_from: '2026-12-24', special_0_hours: 'maybe' },
      { special_0_from: '2026-12-24', special_0_until: '2026-12-26', special_1_from: '2026-12-26' },
    ])
      expect(readSpecialDays(form(bad), now), JSON.stringify(bad)).toBeNull()
    expect(readProfileSection('hours', form({ special_0_from: 'soon' }))).toEqual({ ok: false, reason: 'special' })
  })

  test('a form without them leaves them alone, an empty one clears them', () => {
    expect(readProfileSection('hours', form({ day_0: '9-12' }))).not.toHaveProperty('values.special_days')
    expect(readProfileSection('hours', form({ special_0_from: '' }))).toMatchObject({ ok: true, values: { special_days: '' } })
  })

  test('what is stored is read back, and damage is no error', () => {
    expect(specialDays(JSON.stringify([CHRISTMAS]))).toEqual([CHRISTMAS])
    for (const broken of [null, '', 'x', '{}', '[null]', '[{"from":"soon","until":"later","hours":[]}]'])
      expect(specialDays(broken)).toEqual([])
  })
})

describe('a farm\'s events for a calendar', () => {
  const event = (values: Partial<FarmPostRecord> = {}) => ({ id: 7, kind: 'event', title: 'Open day; come', body: 'One\nTwo, three', happensOn: '2027-05-01', startsAt: '10:00', endsAt: '16:00', createdAt: '2027-01-02T03:04:05.000Z', ...values }) as FarmPostRecord
  const place = { slug: 'hof', name: 'Hof Grünwald', street: 'Am Anger 4', postalCode: '85653', town: 'Aying', region: 'Bayern' }
  const lines = (values?: Partial<FarmPostRecord>) => buildCalendar(place, [event(values)]).replace(/\r\n /g, '').split('\r\n')

  test('times are the farm\'s, with summer time', () => {
    expect(farmMoment('2027-05-01', '10:00').toISOString()).toBe('2027-05-01T08:00:00.000Z')
    expect(farmMoment('2027-01-01', '10:00').toISOString()).toBe('2027-01-01T09:00:00.000Z')
    expect(farmMoment('2027-03-28', '03:00').toISOString(), 'the hour the clock is put forward').toBe('2027-03-28T01:00:00.000Z')
    expect(farmMoment('2027-10-31', '10:00').toISOString()).toBe('2027-10-31T09:00:00.000Z')
    expect(lines()).toContain('DTSTART:20270501T080000Z')
    expect(lines()).toContain('DTEND:20270501T140000Z')
  })

  test('without a time it is the whole day, without an end it has none', () => {
    expect(lines({ startsAt: '', endsAt: '', happensOn: '2027-12-31' })).toContain('DTSTART;VALUE=DATE:20271231')
    expect(lines({ startsAt: '', endsAt: '', happensOn: '2027-12-31' })).toContain('DTEND;VALUE=DATE:20280101')
    expect(lines({ endsAt: '' }).some(line => line.startsWith('DTEND'))).toBeFalse()
  })

  test('typed text cannot add lines of its own, and long lines are folded', () => {
    expect(lines()).toContain('SUMMARY:Open day\\; come\\, Hof Grünwald')
    expect(lines()).toContain('DESCRIPTION:One\\nTwo\\, three')
    expect(lines({ title: 'A\r\nEND:VEVENT', body: 'B\r\nEND:VCALENDAR\rX' }).filter(line => line.startsWith('END:'))).toEqual(['END:VEVENT', 'END:VCALENDAR'])
    expect(lines({ body: 'B\rEND:VEVENT' }).join('\n')).not.toContain('\r')
    const raw = buildCalendar(place, [event({ body: 'äöü🐑 '.repeat(60) })])
    expect(raw.split('\r\n').every(line => new TextEncoder().encode(line).length <= 75)).toBeTrue()
    expect(raw.replace(/\r\n /g, '')).toContain('äöü🐑 '.repeat(60).trimEnd())
  })
})

test('search engines are told the special days, closed ones as midnight to midnight', () => {
  const [business] = farmStructuredDataNodes({ slug: 'hof', name: 'Hof', tagline: '', about: '', foundedYear: null, region: '', town: '', postalCode: '', street: '', phone: '', website: '', instagram: '', facebook: '', youtube: '', hours: WEEK, cover: null, logo: null, rating: null, reviewCount: 0, specialDays: [CHRISTMAS, { from: '2027-02-01', until: '2027-02-01', hours: [['09:00', '10:00']], note: '' }] })
  expect(business!.specialOpeningHoursSpecification).toMatchObject([
    { validFrom: '2026-12-24', validThrough: '2027-01-06', opens: '00:00', closes: '00:00' },
    { validFrom: '2027-02-01', validThrough: '2027-02-01', opens: '09:00', closes: '10:00' },
  ])
})

test('an example farm\'s yearly break is the one that is on or comes next', () => {
  const yearly = { from: '12-24', until: '01-06', note: '' }
  expect(nextBreak(yearly, '2027-01-03')).toMatchObject({ from: '2026-12-24', until: '2027-01-06' })
  expect(nextBreak(yearly, '2027-01-07')).toMatchObject({ from: '2027-12-24', until: '2028-01-06' })
  expect(nextBreak({ from: '08-01', until: '08-14', note: '' }, '2027-08-14')).toMatchObject({ from: '2027-08-01', until: '2027-08-14' })
})
