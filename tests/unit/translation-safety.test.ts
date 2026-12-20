import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

// Translations are substituted into rendered pages verbatim, including inside
// JSON-LD and attribute values, so no translated string may need escaping.
test('no translation needs escaping where it is substituted', () => {
  const offenders: string[] = []
  const walk = (value: unknown, path: string, locale: string): void => {
    if (typeof value === 'string') {
      if (/["\\<]/.test(value))
        offenders.push(`${locale}:${path}`)
    }
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value))
        walk(child, path ? `${path}.${key}` : key, locale)
    }
  }
  for (const locale of ['en', 'de', 'nl'])
    walk(JSON.parse(readFileSync(`resources/translations/${locale}.json`, 'utf8')), '', locale)
  expect(offenders).toEqual([])
})
