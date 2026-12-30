import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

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

// Every static `{t:key}` referenced by a view or partial must exist in the
// English catalog so a missing or renamed key never renders literally on screen.
test('every static translation token in templates exists in en.json', () => {
  const en = JSON.parse(readFileSync('resources/translations/en.json', 'utf8')) as Record<string, unknown>
  const lookup = (key: string): unknown => key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    en,
  )
  const walkFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => (
    entry.isDirectory()
      ? walkFiles(join(dir, entry.name))
      : entry.name.endsWith('.stx')
        ? [join(dir, entry.name)]
        : []
  ))
  const missing: string[] = []
  for (const file of [...walkFiles('resources/views'), ...walkFiles('resources/partials'), ...walkFiles('resources/components')]) {
    const content = readFileSync(file, 'utf8')
    for (const match of content.matchAll(/\{t:([A-Za-z0-9_.]+)\}/g)) {
      if (typeof lookup(match[1]!) !== 'string')
        missing.push(`${file}:${match[1]}`)
    }
  }
  expect(missing).toEqual([])
})

// A sentence is translated whole with `{name}` placeholders for its values,
// so every language must carry the same placeholders: a missing one drops a
// number from the page, and a renamed one is shown to the reader as written.
test('every translation carries the same placeholders as the English', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
  const flatten = (value: unknown, path: string, into: Map<string, string>): Map<string, string> => {
    if (typeof value === 'string')
      into.set(path, value)
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value))
        flatten(child, path ? `${path}.${key}` : key, into)
    }
    return into
  }
  const read = (locale: string) => flatten(JSON.parse(readFileSync(`resources/translations/${locale}.json`, 'utf8')), '', new Map())
  const english = read('en')
  const mismatches: string[] = []
  for (const locale of ['de', 'nl']) {
    const other = read(locale)
    for (const [key, text] of english) {
      if (placeholders(other.get(key) ?? '').join() !== placeholders(text).join())
        mismatches.push(`${locale}:${key}`)
    }
  }
  expect(mismatches).toEqual([])
})
