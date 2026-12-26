/**
 * The native apps' strings and number formats, in the device's language.
 *
 * The stx native backend has no `{t:key}` pass, so native screens read their
 * text from here: `i18n.native.tones.airworthy` in a template or script. Only the
 * `native` namespace of each locale file is imported, so the bundle carries
 * those strings and nothing of the website's.
 *
 * Write every read as the whole chain from `i18n.native`: `buddy i18n:audit`
 * counts a key as read when it sees that chain in the source, and the native
 * strings test checks that every chain names a real key.
 */
import { native as de } from '../translations/de.json'
import { native as en } from '../translations/en.json'
import { native as nl } from '../translations/nl.json'

/** The languages the native apps are translated into. */
export type NativeLocale = 'en' | 'de' | 'nl'

/** The native namespace, shaped like the English file every locale matches. */
export type NativeStrings = typeof en

const STRINGS: Record<NativeLocale, NativeStrings> = { en, de, nl }

const FORMAT_LOCALES: Record<NativeLocale, string> = { en: 'en-GB', de: 'de-DE', nl: 'nl-NL' }

/**
 * The first of the device's preferred languages the app is translated into,
 * as the system picks an app's language: `['fr-FR', 'de-AT']` gives German.
 * English when none is.
 */
export function nativeLocaleFrom(languages: readonly unknown[]): NativeLocale {
  for (const language of languages) {
    const code = String(language ?? '').trim().toLowerCase().split(/[-_]/)[0]
    if (code === 'en' || code === 'de' || code === 'nl')
      return code
  }
  return 'en'
}

/**
 * The device's preferred languages, most preferred first. The iOS and Android
 * Craft hosts set `navigator.languages` and `navigator.language` from the
 * system before a screen's script runs.
 */
export function deviceLanguages(): string[] {
  const nav = (globalThis as { navigator?: { languages?: unknown, language?: unknown } }).navigator
  const listed = Array.isArray(nav?.languages) ? nav.languages : []
  return [...listed, nav?.language].filter((value): value is string => typeof value === 'string' && value.trim() !== '')
}

/** The language the app shows, chosen once when the screen loads. */
export const nativeLocale: NativeLocale = nativeLocaleFrom(deviceLanguages())

/** The strings for a locale, under the namespace the audit reads. */
export function nativeStringsFor(locale: NativeLocale): { native: NativeStrings } {
  return { native: STRINGS[locale] }
}

/** The app's strings: `i18n.native.<group>.<key>`. */
export const i18n: { native: NativeStrings } = nativeStringsFor(nativeLocale)

/** The BCP 47 tag the app writes numbers and times in. */
export function nativeFormatLocale(locale: NativeLocale = nativeLocale): string {
  return FORMAT_LOCALES[locale]
}

/** A number as the language writes it, with a decimal comma in German and Dutch and no grouping. */
export function formatNativeNumber(value: number, maximumFractionDigits = 2, locale: NativeLocale = nativeLocale): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale], { maximumFractionDigits, useGrouping: false }).format(value)
}

/** A number to a fixed count of decimals, as `toFixed` gives it, in the language's notation. */
export function formatNativeFixed(value: number, digits: number, locale: NativeLocale = nativeLocale): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale], { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(value)
}

/** A clock time (`06:40`) as the language writes it. */
export function formatNativeClock(date: Date, locale: NativeLocale = nativeLocale): string {
  return new Intl.DateTimeFormat(FORMAT_LOCALES[locale], { hour: '2-digit', minute: '2-digit' }).format(date)
}

/**
 * Replace `{name}` placeholders in a translated string. A number is written
 * as the language writes it; a string goes in as it is.
 */
export function fill(text: string, values: Record<string, string | number> = {}, locale: NativeLocale = nativeLocale): string {
  return String(text ?? '').replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in values))
      return whole
    const value = values[name]
    return typeof value === 'number' && Number.isFinite(value) ? formatNativeNumber(value, 6, locale) : String(value)
  })
}

/** The singular or plural form of a counted phrase, with `{count}` and any other placeholders filled. */
export function plural(count: number, one: string, other: string, values: Record<string, string | number> = {}, locale: NativeLocale = nativeLocale): string {
  return fill(Number(count) === 1 ? one : other, { ...values, count }, locale)
}
