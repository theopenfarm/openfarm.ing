import { describe, expect, it } from 'bun:test'
import { Glob } from 'bun'
import de from '../../resources/translations/de.json'
import en from '../../resources/translations/en.json'
import nl from '../../resources/translations/nl.json'
import { airworthinessTone, detectionSeverityTone, flightPurposeLabel, securityModeLabel } from '../../resources/functions/openfarm-tones'
import { fill, formatNativeClock, formatNativeFixed, formatNativeNumber, nativeFormatLocale, nativeLocaleFrom, nativeStringsFor, plural } from '../../resources/native/native-i18n'
import { formatHectares, maskToken } from '../../resources/native/openfarm-client'

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = '', into = new Map<string, string>()): Map<string, string> {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === 'string')
      into.set(prefix + key, value)
    else
      flatten(value, `${prefix}${key}.`, into)
  }
  return into
}

const native = {
  en: flatten(en.native as Tree),
  de: flatten(de.native as Tree),
  nl: flatten(nl.native as Tree),
}

/** Everything the native apps run: their screens, the shared components and the modules they import. */
const NATIVE_SOURCES = [
  'resources/native/**/*.stx',
  'resources/native/**/*.ts',
  'resources/components/OpenFarm*.stx',
  'resources/functions/openfarm-tones.ts',
]

async function nativeSources(): Promise<Array<{ file: string, text: string }>> {
  const files = NATIVE_SOURCES.flatMap(pattern => [...new Glob(pattern).scanSync('.')]).sort()
  return Promise.all(files.map(async file => ({ file, text: await Bun.file(file).text() })))
}

/**
 * Props `@stacksjs/components` reads only from `$props` when the screen is
 * compiled, never through `useReactiveProp`: a bound value compiles to empty
 * text. They stay English until the components take bound values.
 */
const COMPILE_TIME_PROPS = new Set(['SettingsWindow.title', 'SettingsSidebarItem.label', 'SettingsPane.title'])

/** Names that read the same in every language. */
const PROPER_NAMES = new Set(['Open Farming', 'DET-'])

const STRING_PROPERTIES = new Set(['length', 'toUpperCase', 'toLowerCase', 'replace', 'split', 'trim'])

/** Whether a chain read after `i18n.native` names a string, a group, or a property of a string. */
function resolves(chain: string): boolean {
  if (native.en.has(chain))
    return true
  const parts = chain.split('.')
  if (STRING_PROPERTIES.has(parts.at(-1)!) && native.en.has(parts.slice(0, -1).join('.')))
    return true
  return [...native.en.keys()].some(key => key.startsWith(`${chain}.`))
}

describe('native app strings', () => {
  it('has every native key in English, German and Dutch, with the same placeholders', () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
    expect(native.en.size).toBeGreaterThan(300)
    for (const locale of ['de', 'nl'] as const) {
      expect([...native[locale].keys()].sort()).toEqual([...native.en.keys()].sort())
      for (const [key, english] of native.en) {
        const translated = native[locale].get(key)!
        expect({ key, placeholders: placeholders(translated) }).toEqual({ key, placeholders: placeholders(english) })
      }
    }
  })

  it('writes no empty string and no em or en dash in any language', () => {
    for (const locale of ['en', 'de', 'nl'] as const) {
      for (const [key, value] of native[locale]) {
        expect({ locale, key, empty: value.trim() === '' }).toEqual({ locale, key, empty: false })
        expect({ locale, key, dash: /[\u2013\u2014]/.test(value) }).toEqual({ locale, key, dash: false })
      }
    }
  })

  it('reads only keys that exist', async () => {
    const missing: string[] = []
    let reads = 0
    for (const { file, text } of await nativeSources()) {
      for (const match of text.matchAll(/i18n\.native((?:\.[A-Za-z_$][\w$]*)+)/g)) {
        reads++
        const chain = match[1]!.slice(1)
        if (!resolves(chain))
          missing.push(`${file}: i18n.native.${chain}`)
      }
    }
    expect(reads).toBeGreaterThan(300)
    expect(missing).toEqual([])
  })

  it('keeps no hard-coded English text in the native screens', async () => {
    const leftovers: string[] = []
    const boundValue = /:(?:text|title|label|header|footer|placeholder|description|subtitle|accessibilityLabel|aria-label)="([^"]*)"/g
    const stringLiteral = /'((?:[^'\\]|\\.)*)'/g
    const staticText = /<([\w-]+)\b[^<>]*?\s(title|label|header|footer|placeholder|description|subtitle|accessibilityLabel|aria-label)="([^"<>\n]*[a-z]{3,}[^"<>\n]*)"([^<>]*)>/g
    // An address, a path or a token shape is not text to translate.
    const notText = /^(?:https?:\/\/\S+|~\/\S*|\S+@\S+\.\S+|of_live_\.{3})$/
    for (const { file, text } of await nativeSources()) {
      if (!file.endsWith('.stx'))
        continue
      for (const [, value] of text.matchAll(boundValue)) {
        for (const [, literal] of value!.matchAll(stringLiteral)) {
          // A lower-case code (`'summary'`, `'night_armed'`, `'start:'` before an id) is compared, not shown.
          if (/[A-Za-z]{3,}/.test(literal!) && !/^[a-z][\w-]*:?$/.test(literal!) && !PROPER_NAMES.has(literal!))
            leftovers.push(`${file}: '${literal}'`)
        }
      }
      for (const [, tag, attribute, value, rest] of text.matchAll(staticText)) {
        // The settings shell reads these at compile time only, so they cannot follow the device language yet.
        if (COMPILE_TIME_PROPS.has(`${tag}.${attribute}`))
          continue
        // A static twin of a bound label feeds the settings search, which reads `data-label`.
        if (rest!.includes(`:${attribute}=`))
          continue
        if (notText.test(value!))
          continue
        leftovers.push(`${file}: <${tag} ${attribute}="${value}">`)
      }
    }
    expect(leftovers).toEqual([])
  })
})

describe('the native locale', () => {
  it('follows the first preferred language the app is translated into', () => {
    expect(nativeLocaleFrom(['de-AT', 'en-GB'])).toBe('de')
    expect(nativeLocaleFrom(['fr-FR', 'nl-BE'])).toBe('nl')
    expect(nativeLocaleFrom(['nl_NL'])).toBe('nl')
    expect(nativeLocaleFrom(['EN-us', 'de'])).toBe('en')
    expect(nativeLocaleFrom(['fr', 'it'])).toBe('en')
    expect(nativeLocaleFrom([])).toBe('en')
  })

  it('runs in English where no language is set, as under Bun', () => {
    expect(maskToken('')).toBe('Demo mode (no token)')
    expect(formatHectares(4.25)).toBe('4.3 ha')
    expect(formatHectares(42.4)).toBe('42 ha')
    expect(airworthinessTone(true).label).toBe('Ready to fly')
    expect(detectionSeverityTone('high').label).toBe('Urgent')
    expect(flightPurposeLabel('plant-disease-detection')).toBe('Plant diseases')
    expect(flightPurposeLabel('gate-check')).toBe('gate check')
    expect(securityModeLabel('night_armed')).toBe('Night watch')
  })

  it('writes numbers and sentences as German and Dutch write them', () => {
    expect(formatNativeNumber(4.25, 1, 'de')).toBe('4,3')
    expect(formatNativeFixed(0.5, 2, 'nl')).toBe('0,50')
    expect(formatNativeNumber(12500, 0, 'de')).toBe('12500')
    expect(fill(nativeStringsFor('de').native.client.hectares, { value: 1.5 }, 'de')).toBe('1,5 ha')
    expect(fill(nativeStringsFor('nl').native.client.signedIn, { name: 'Hof' }, 'nl')).toBe('Aangemeld bij Hof.')
    expect(plural(1, 'one {count}', 'other {count}', {}, 'de')).toBe('one 1')
    expect(nativeStringsFor('de').native.tones.airworthy).toBe('Startklar')
    expect(nativeStringsFor('nl').native.tones.grounded).toBe('Mag niet vliegen')
  })

  it('writes them exactly as Intl does', () => {
    const values = [0, 0.0000001, 0.004, 0.5, 1, 1.005, 1.5, 2.345, 4.25, 9.95, 10, 42.4, 99.999, 1000, 12500.75, 1234567.891, -0.5, -4.25, -12.3]
    for (const locale of ['en', 'de', 'nl'] as const) {
      for (const value of values) {
        for (const digits of [0, 1, 2, 6]) {
          const most = new Intl.NumberFormat(nativeFormatLocale(locale), { maximumFractionDigits: digits, useGrouping: false }).format(value)
          const exactly = new Intl.NumberFormat(nativeFormatLocale(locale), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(value)
          // Intl writes `-0` for a negative number rounded away; a farmer reads 0.
          expect({ locale, value, digits, most: formatNativeNumber(value, digits, locale) }).toEqual({ locale, value, digits, most: most.replace(/^-0$/, '0') })
          expect({ locale, value, digits, exactly: formatNativeFixed(value, digits, locale) }).toEqual({ locale, value, digits, exactly: exactly.replace(/^-(0(?:[.,]0*)?)$/, '$1') })
        }
      }
      for (const at of [new Date(2026, 0, 5, 0, 7), new Date(2026, 6, 14, 6, 40), new Date(2026, 11, 26, 23, 59)])
        expect(formatNativeClock(at)).toBe(new Intl.DateTimeFormat(nativeFormatLocale(locale), { hour: '2-digit', minute: '2-digit' }).format(at))
    }
  })

  it('needs no Intl, which the Mac app\'s engine does not have', async () => {
    const users = (await nativeSources()).filter(({ text }) => /\bIntl\s*\./.test(text.replace(/`Intl`/g, ''))).map(({ file }) => file)
    expect(users).toEqual([])
  })
})
