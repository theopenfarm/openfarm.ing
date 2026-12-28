import type { SiteLocale } from '../translations'
import type { OpeningHours } from './fields'
import type { FarmProfileRecord } from './profiles'
import { pageLocale } from '../translations'
import { dayHoursText } from './fields'

/** How a farm's facts are written on a page. */

/** The farms listed here are in Germany, Austria and the Netherlands, which share a clock. */
const FARM_TIME_ZONE = 'Europe/Berlin'
const DAY_LOCALES: Record<SiteLocale, string> = { en: 'en-GB', de: 'de-DE', nl: 'nl-NL' }

/** Monday to Sunday in the page's language. */
export function weekdayNames(locale: SiteLocale = pageLocale()): string[] {
  const format = new Intl.DateTimeFormat(DAY_LOCALES[locale], { weekday: 'long', timeZone: 'UTC' })
  // The first of January 2024 was a Monday.
  return Array.from({ length: 7 }, (_, day) => format.format(new Date(Date.UTC(2024, 0, 1 + day))))
}

function farmClock(now: Date): { day: number, time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: FARM_TIME_ZONE }).formatToParts(now).map(part => [part.type, part.value]))
  return { day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday!), time: `${parts.hour}:${parts.minute}` }
}

/** Whether a farm is open right now, by the hours it gave. */
export function isOpenNow(hours: OpeningHours, now = new Date()): boolean {
  const { day, time } = farmClock(now)
  return (hours[day] ?? []).some(([from, until]) => from <= time && time < until)
}

/** The week as rows to print; a closed day has no times. */
export function hoursRows(hours: OpeningHours, now = new Date(), locale: SiteLocale = pageLocale()): { day: string, times: string, today: boolean }[] {
  const { day: today } = farmClock(now)
  return weekdayNames(locale).map((day, index) => ({ day, times: dayHoursText(hours[index] ?? []), today: index === today }))
}

/** "Aying, Bavaria", without saying the same place twice. */
export function placeText(farm: Pick<FarmProfileRecord, 'town' | 'region'>): string {
  return [...new Set([farm.town, farm.region].filter(Boolean))].join(', ')
}

export function addressLines(farm: Pick<FarmProfileRecord, 'street' | 'postalCode' | 'town' | 'region'>): string[] {
  return [farm.street, [farm.postalCode, farm.town].filter(Boolean).join(' '), farm.region].filter(Boolean)
}

/** Where to find it on a map. Only for a full address, since a town alone would point at its middle. */
export function mapHref(farm: Pick<FarmProfileRecord, 'street' | 'postalCode' | 'town'>): string {
  return farm.street && farm.town ? `https://www.openstreetmap.org/search?query=${encodeURIComponent([farm.street, farm.postalCode, farm.town].filter(Boolean).join(' '))}` : ''
}

/** A web address as a person reads it. */
export function siteLabel(url: string): string {
  return url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '')
}

export function starsText(rating: number): string {
  const full = Math.max(0, Math.min(5, Math.round(rating)))
  return '\u2605'.repeat(full) + '\u2606'.repeat(5 - full)
}
