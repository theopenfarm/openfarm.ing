/**
 * Sentences the security engine writes, as a key and values rather than
 * finished English, so a page can show them in the reader's language.
 *
 * The engine still stores and returns English (incidents, emails, the API);
 * it builds that English from the same messages, so the two never drift.
 * The sentences live in the translation files under `securityEngine`.
 */
import type { SiteLocale, Translations } from '../translations'
import { fillPlaceholders, translationsFor } from '../translations'

export type SecurityEngineKey = keyof Translations['securityEngine']

/** Enum domains a message value can name; each is labelled under `enums` in the translations. */
export type SecurityEnumDomain = 'threatKind' | 'incidentSeverity' | 'securityMode' | 'presenceKind' | 'securitySubject' | 'verificationPlatform' | 'sensorKind' | 'deterrentCue'

/**
 * One value in a message:
 * - a number or plain text, shown as it is;
 * - an enum token, shown as that domain's label;
 * - another engine phrase, by key;
 * - farm data (a zone, sensor or pass name): shown as recorded, or as the
 *   demonstration scenarios' translation of it where one exists. Several
 *   names are joined with " + ".
 */
export type SecurityMessageValue
  = | string
    | number
    | { enum: SecurityEnumDomain, value: string }
    | { phrase: SecurityEngineKey }
    | { data: string[] }

export interface SecurityMessage {
  key: SecurityEngineKey
  values?: Record<string, SecurityMessageValue>
}

export function securityMessage(key: SecurityEngineKey, values?: Record<string, SecurityMessageValue>): SecurityMessage {
  return values ? { key, values } : { key }
}

/** `wolf_at_fence` as "Wolf at fence", for a token no label covers. */
export function humanizeToken(raw: string): string {
  const text = raw.trim().replace(/_/g, ' ')
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

/** The key a scenario's recorded text is translated under: its English, lower-cased and dashed. */
export function scenarioTextKey(text: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** A demonstration scenario's recorded text in `locale`; anything without a translation stays as recorded. */
export function scenarioText(text: string, locale: SiteLocale): string {
  const table = translationsFor(locale).securityScenarioText as Record<string, string>
  return table[scenarioTextKey(text)] ?? text
}

/** An enum token's label in `locale`, or the token made readable when the domain does not list it. */
export function securityEnumLabel(domain: SecurityEnumDomain, value: string, locale: SiteLocale): string {
  const labels = translationsFor(locale).enums[domain] as Record<string, string>
  return labels[value] ?? humanizeToken(value)
}

function resolve(value: SecurityMessageValue, locale: SiteLocale): string | number {
  if (typeof value === 'string' || typeof value === 'number')
    return value
  if ('enum' in value)
    return securityEnumLabel(value.enum, value.value, locale)
  if ('phrase' in value)
    return (translationsFor(locale).securityEngine as Record<string, string>)[value.phrase] ?? value.phrase
  return value.data.map(text => scenarioText(text, locale)).join(' + ')
}

export function renderSecurityMessage(message: SecurityMessage, locale: SiteLocale = 'en'): string {
  const sentence = (translationsFor(locale).securityEngine as Record<string, string>)[message.key] ?? message.key
  const values = Object.fromEntries(Object.entries(message.values ?? {}).map(([name, value]) => [name, resolve(value, locale)]))
  return fillPlaceholders(sentence, values, locale)
}
