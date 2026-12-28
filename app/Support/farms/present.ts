import type { SiteLocale } from '../translations'
import type { OpeningHours } from './fields'
import type { FarmProfileRecord } from './profiles'
import type { PublicLocation } from './location'
import { fillPlaceholders, pageLocale, translationsFor } from '../translations'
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

/** The way there, when the farm shows where it is; its address looked up otherwise. */
export function directionsHref(farm: Pick<FarmProfileRecord, 'street' | 'postalCode' | 'town'> & { location: PublicLocation | null }): string {
  return farm.location?.precision === 'exact'
    ? `https://www.openstreetmap.org/directions?route=${encodeURIComponent(`;${farm.location.latitude},${farm.location.longitude}`)}`
    : mapHref(farm)
}

/** "€2.80 / kg", or an empty string when the farm names no price. */
export function priceText(cents: number | null, unit: string, locale: SiteLocale = pageLocale()): string {
  if (cents === null)
    return ''
  const price = new Intl.NumberFormat(DAY_LOCALES[locale], { style: 'currency', currency: 'EUR' }).format(cents / 100)
  return unit ? `${price} / ${unit}` : price
}

/** The same amount as it goes into the form, which reads it back with `readPrice`. */
export function priceField(cents: number | null, locale: SiteLocale = pageLocale()): string {
  const amount = cents === null ? '' : (cents / 100).toFixed(2)
  return locale === 'en' ? amount : amount.replace('.', ',')
}

export function monthNames(locale: SiteLocale = pageLocale(), length: 'long' | 'short' = 'long'): string[] {
  const format = new Intl.DateTimeFormat(DAY_LOCALES[locale], { month: length, timeZone: 'UTC' })
  return Array.from({ length: 12 }, (_, month) => format.format(new Date(Date.UTC(2024, month, 1))))
}

/** "October to March, June": months that follow each other as one stretch, across the new year too. Empty for all year. */
export function seasonText(season: readonly number[], locale: SiteLocale = pageLocale()): string {
  if (season.length === 0 || season.length === 12)
    return ''
  const names = monthNames(locale)
  const has = (month: number): boolean => season.includes((month + 11) % 12 + 1)
  return season.filter(month => !has(month - 1)).map((from) => {
    let until = from
    while (has(until + 1))
      until++
    return until === from ? names[from - 1]! : fillPlaceholders(translationsFor(locale).farms.monthRange, { from: names[from - 1]!, until: names[(until - 1) % 12]! })
  }).join(', ')
}

/** A web address as a person reads it. */
export function siteLabel(url: string): string {
  return url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '')
}
