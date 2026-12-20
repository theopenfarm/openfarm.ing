import de from '../../resources/translations/de.json'
import en from '../../resources/translations/en.json'
import nl from '../../resources/translations/nl.json'

/** The languages the site is translated into. */
export type SiteLocale = 'en' | 'de' | 'nl'

/** One locale's strings, shaped like the English file every locale matches. */
export type Translations = typeof en

const TRANSLATIONS: Record<SiteLocale, Translations> = { en, de, nl }

/** A locale code from a request or record, falling back to English. */
export function siteLocale(value: unknown): SiteLocale {
  return value === 'de' || value === 'nl' ? value : 'en'
}

/**
 * A locale's strings for text the stx translation pass never sees, such as
 * an email rendered outside a page request. `buddy i18n:audit` keeps every
 * locale's keys identical to English, so the shape holds for each.
 */
export function translationsFor(locale: SiteLocale): Translations {
  return TRANSLATIONS[locale]
}

/** Replace `{name}` placeholders in a translated string. */
export function fillPlaceholders(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole))
}
