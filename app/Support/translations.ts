import { config } from '@stacksjs/config'
import de from '../../resources/translations/de.json'
import en from '../../resources/translations/en.json'
import nl from '../../resources/translations/nl.json'

/** The languages the site is translated into. */
export type SiteLocale = 'en' | 'de' | 'nl'

/** One locale's strings, shaped like the English file every locale matches. */
export type Translations = typeof en

const TRANSLATIONS: Record<SiteLocale, Translations> = { en, de, nl }

/** A locale code (`de`, `nl-NL`) from a request or record, falling back to English. */
export function siteLocale(value: unknown): SiteLocale {
  const code = String(value ?? '').trim().toLowerCase().split('-')[0]
  return code === 'de' || code === 'nl' ? code : 'en'
}

/**
 * A locale's strings for text the stx translation pass never sees, such as
 * an email rendered outside a page request. `buddy i18n:audit` keeps every
 * locale's keys identical to English, so the shape holds for each.
 */
export function translationsFor(locale: SiteLocale): Translations {
  return TRANSLATIONS[locale]
}

/**
 * The strings for the locale the current page renders in, for a sentence
 * with a value inside it: `{t:key}` markers are substituted after rendering
 * and take no values, so such a sentence is filled in the page script.
 */
export function pageTranslations(): Translations {
  return translationsFor(pageLocale())
}

/** The language the current page renders in. */
export function pageLocale(): SiteLocale {
  const context = (globalThis as { __stxServeContext?: { locale?: string } }).__stxServeContext
  return siteLocale(context?.locale)
}

const FORMAT_LOCALES: Record<SiteLocale, string> = { en: 'en-GB', de: 'de-DE', nl: 'nl-NL' }

/**
 * A number as the language writes it: a decimal comma in German and Dutch.
 * Digits stay ungrouped, as in the site's readouts, and what rounds to zero
 * has no minus sign: a farmer reads "-0 °C" as a mistake.
 */
export function formatNumber(value: number, locale: SiteLocale = pageLocale(), maximumFractionDigits = 2): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale], { maximumFractionDigits, useGrouping: false, signDisplay: 'negative' }).format(value)
}

/**
 * A figure a template prints, as the language writes it. A number, or a
 * numeric string as SQLite hands some columns back, gets the language's
 * decimal separator and at most two decimals; anything else is printed as it
 * is, and a missing value as nothing.
 */
export function formatFigure(value: unknown, locale: SiteLocale = pageLocale()): string {
  if (value === null || value === undefined)
    return ''
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : Number.NaN
  return Number.isFinite(numeric) ? formatNumber(numeric, locale) : String(value)
}

/** An amount of money in whole euros, grouped as the language writes it: "EUR 24,000", "EUR 24.000". */
export function formatEuros(value: number, locale: SiteLocale = pageLocale()): string {
  return `EUR ${new Intl.NumberFormat(FORMAT_LOCALES[locale], { maximumFractionDigits: 0, useGrouping: true }).format(value)}`
}

/**
 * A reading to a fixed number of decimals, as the language writes it: what
 * `toFixed` gives, with a decimal comma in German and Dutch.
 */
export function formatFixed(value: number, digits: number, locale: SiteLocale = pageLocale()): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale], { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(value)
}

/** A share from 0 to 1 as a whole percentage, as the language writes it ("87%", "87 %"). */
export function formatPercent(share: number, locale: SiteLocale = pageLocale()): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale], { style: 'percent', maximumFractionDigits: 0 }).format(share)
}

/** The BCP 47 tag a page's numbers and dates are written in. */
export function numberLocale(locale: SiteLocale = pageLocale()): string {
  return FORMAT_LOCALES[locale]
}

/**
 * A recorded time as the language writes a date and time, in the app's
 * zone (`config/app.ts`) whatever zone the server runs in. A stored value
 * without a zone (`2026-04-18 06:40:00`) is UTC, as SQLite writes it. A
 * missing value is empty, and an unreadable one comes back as it was.
 */
export function formatDateTime(value: string | null | undefined, locale: SiteLocale = pageLocale()): string {
  const text = String(value ?? '').trim()
  if (!text)
    return ''
  const stamp = text.replace(' ', 'T')
  const parsed = new Date(/(?:z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : `${stamp}Z`)
  if (Number.isNaN(parsed.getTime()))
    return text
  return new Intl.DateTimeFormat(FORMAT_LOCALES[locale], { dateStyle: 'long', timeStyle: 'short', timeZone: config.app.timezone || 'UTC' }).format(parsed)
}

/** The time of day of an instant as the language writes it, in the app's zone. */
export function formatTime(value: string, locale: SiteLocale = pageLocale()): string {
  return new Intl.DateTimeFormat(FORMAT_LOCALES[locale], { timeStyle: 'short', timeZone: config.app.timezone || 'UTC' }).format(new Date(value))
}

/**
 * A recorded day as the language writes it: "15 Apr 2026", "15.04.2026",
 * "15 apr 2026". A bare `2026-04-15` is a calendar day and is not shifted; a
 * timestamp is read as `formatDateTime` reads it and given its day in the
 * app's zone. A missing value is empty, and an unreadable one comes back as
 * it was.
 */
export function formatDay(value: string | null | undefined, locale: SiteLocale = pageLocale()): string {
  const text = String(value ?? '').trim()
  if (!text)
    return ''
  const calendarDay = /^\d{4}-\d{2}-\d{2}$/.test(text)
  const stamp = calendarDay ? `${text}T00:00:00Z` : text.replace(' ', 'T')
  const parsed = new Date(calendarDay || /(?:z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : `${stamp}Z`)
  if (Number.isNaN(parsed.getTime()))
    return text
  return new Intl.DateTimeFormat(FORMAT_LOCALES[locale], { dateStyle: 'medium', timeZone: calendarDay ? 'UTC' : (config.app.timezone || 'UTC') }).format(parsed)
}

/** A day, or a first and last day, as the language writes them; empty when there is no first day. */
export function formatDayRange(from: string | null | undefined, until: string | null | undefined, locale: SiteLocale = pageLocale()): string {
  const first = formatDay(from, locale)
  const last = formatDay(until, locale)
  return first && last && last !== first ? `${first} - ${last}` : first
}

/**
 * Replace `{name}` placeholders in a translated string. A number is written
 * as the language writes it (`1,6` in German and Dutch); a string is put in
 * as it is, so a figure already formatted for display stays as it was.
 */
export function fillPlaceholders(text: string, values: Record<string, string | number>, locale: SiteLocale = pageLocale()): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in values))
      return whole
    const value = values[name]
    return typeof value === 'number' && Number.isFinite(value) ? formatNumber(value, locale, 6) : String(value)
  })
}

/**
 * Resolve the `{t:key}` tokens in `text` now, where the page would resolve
 * them only after its server script ran. For a value that has to be measured
 * or cut first, such as a catalog summary that becomes a meta description.
 * A token naming no string is left as it is.
 */
export function translateTokens(text: string, locale: SiteLocale = pageLocale()): string {
  const table = translationsFor(locale) as unknown as Record<string, unknown>
  return text.replace(/\{t:([\w.-]+)\}/g, (whole, key: string) => {
    let node: unknown = table
    for (const part of key.split('.')) {
      if (!node || typeof node !== 'object')
        return whole
      node = (node as Record<string, unknown>)[part]
    }
    return typeof node === 'string' ? node : whole
  })
}

/**
 * Pick the singular or plural form of a counted phrase and fill `{count}`
 * and any other placeholders it carries.
 */
export function countText(count: number, one: string, other: string, values: Record<string, string | number> = {}): string {
  return fillPlaceholders(Number(count) === 1 ? one : other, { ...values, count })
}

/** What an audit log entry's action code (`team.access_revoked`) means, in the page's words. A code without a name yet is shown beside "Other activity". */
export function auditActionText(action: string, locale: SiteLocale = pageLocale()): string {
  const names: Record<string, string> = translationsFor(locale).enums.auditAction
  const key = action.replace(/\W+/g, '_')
  return Object.hasOwn(names, key) && key !== 'other' ? names[key]! : `${names.other} (${action})`
}

/**
 * Split a translated sentence at its one `{name}` placeholder and fill the
 * others, so markup (a link, an emphasised figure) sits wherever each
 * language puts it: the page renders `before`, the markup, then `after`.
 */
export function splitAtPlaceholder(text: string, name: string, values: Record<string, string | number> = {}): { before: string, after: string } {
  const parts = text.split(`{${name}}`)
  if (parts.length !== 2)
    throw new Error(`Expected exactly one {${name}} in "${text}"`)
  return { before: fillPlaceholders(parts[0]!, values), after: fillPlaceholders(parts[1]!, values) }
}
