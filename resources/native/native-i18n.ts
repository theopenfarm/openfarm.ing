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

/*
 * Numbers and times are written here and not with `Intl`: the Mac app's compact
 * engine has none, and a call to it there throws and takes the screen's data along.
 */

/**
 * `value` to `digits` decimals in the language's notation, a half rounded away
 * from zero. It rounds the number as written, so 9.95 gives 10 as `Intl` does;
 * `toFixed` alone rounds the binary value just below it, to 9.9.
 */
function writeDecimals(value: number, digits: number, locale: NativeLocale): string {
  const scaled = Number(`${Math.abs(value)}e${digits}`)
  const size = Number.isFinite(scaled) ? Number(`${Math.round(scaled)}e-${digits}`) : Math.abs(value)
  // Rounded away to nothing is a plain zero, never `-0`.
  const text = (value < 0 && size !== 0 ? -size : size).toFixed(digits)
  return locale === 'en' ? text : text.replace('.', ',')
}

/** A number as the language writes it, with a decimal comma in German and Dutch and no grouping. */
export function formatNativeNumber(value: number, maximumFractionDigits = 2, locale: NativeLocale = nativeLocale): string {
  const text = writeDecimals(value, maximumFractionDigits, locale)
  return /[.,]/.test(text) ? text.replace(/[.,]?0+$/, '') : text
}

/** A number to a fixed count of decimals, in the language's notation. */
export function formatNativeFixed(value: number, digits: number, locale: NativeLocale = nativeLocale): string {
  return writeDecimals(value, digits, locale)
}

/** A clock time (`06:40`), which all three languages write the same way. */
export function formatNativeClock(date: Date): string {
  return [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, '0')).join(':')
}

/** A date (`2026-12-29`, with or without a time) as `29 Dec`, `29. Dez.` or `29 dec`; other text as it is. */
export function formatNativeDay(value: string, locale: NativeLocale = nativeLocale): string {
  const [, month, day] = /^\d{4}-(\d{2})-(\d{2})/.exec(String(value ?? '')) ?? []
  const name = nativeStringsFor(locale).native.months.split(' ')[Number(month) - 1]
  return name ? `${Number(day)}${locale === 'de' ? '.' : ''} ${name}` : String(value ?? '')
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
