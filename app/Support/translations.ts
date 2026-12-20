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
 * Digits stay ungrouped, as in the site's readouts.
 */
export function formatNumber(value: number, locale: SiteLocale = pageLocale(), maximumFractionDigits = 2): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale], { maximumFractionDigits, useGrouping: false }).format(value)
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

/** Replace `{name}` placeholders in a translated string. */
export function fillPlaceholders(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole))
}

/**
 * Pick the singular or plural form of a counted phrase and fill `{count}`
 * and any other placeholders it carries.
 */
export function countText(count: number, one: string, other: string, values: Record<string, string | number> = {}): string {
  return fillPlaceholders(Number(count) === 1 ? one : other, { ...values, count })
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
