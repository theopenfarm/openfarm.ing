import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import de from '../../resources/translations/de.json'
import en from '../../resources/translations/en.json'
import nl from '../../resources/translations/nl.json'

/**
 * `{t:key}` markers are replaced after rendering with the HTML-escaped value,
 * which is right in markup and wrong inside a client script: there a Dutch
 * "camera's" arrives as the JS string "camera&#39;s" and an "&" as "&amp;",
 * and text written with textContent shows the entity. So a key a client
 * script reads must not need escaping in any language.
 *
 * The same holds for a marker quoted as a JS string inside the markup, in an
 * `@click` or `@submit` handler or a `{{ }}` expression the client evaluates:
 * the browser decodes `&#39;` back to an apostrophe there, which ends the
 * string early. Double-quoted markers in markup are ordinary attributes.
 */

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

const locales = { en: flatten(en as Tree), de: flatten(de as Tree), nl: flatten(nl as Tree) }
const CLIENT_SCRIPT = /<script(?![^>]*\bserver\b)[^>]*>([\s\S]*?)<\/script>/g
const ANY_SCRIPT = /<script\b[^>]*>[\s\S]*?<\/script>/g
const MARKER = /\{t:([a-z][\w.-]*)\}/gi
const QUOTED_MARKER = /'\{t:([a-z][\w.-]*)\}'/gi

/** The JS a template hands the browser: its client scripts, and quoted markers in its markup. */
function clientCode(template: string): string[] {
  const scripts = [...template.matchAll(CLIENT_SCRIPT)].map(([, script]) => script!)
  const markup = template.replace(ANY_SCRIPT, '')
  return [...scripts, ...[...markup.matchAll(QUOTED_MARKER)].map(([quoted]) => quoted)]
}
const NEEDS_ESCAPING = /[&<>"']/

describe('translations read by client scripts survive HTML escaping', () => {
  const templates = [...new Glob('resources/**/*.stx').scanSync('.')].sort()

  test('the scan finds client-script translations', async () => {
    let markers = 0
    for (const file of templates) {
      for (const code of clientCode(await Bun.file(file).text()))
        markers += [...code.matchAll(MARKER)].length
    }
    expect(markers).toBeGreaterThan(0)
  })

  for (const file of templates) {
    test(file, async () => {
      const problems: string[] = []
      for (const code of clientCode(await Bun.file(file).text())) {
        for (const [, key] of code.matchAll(MARKER)) {
          // A marker ending in "." is the prefix of a key built at runtime.
          const keys = key!.endsWith('.') ? [...locales.en.keys()].filter(k => k.startsWith(key!)) : [key!]
          for (const k of keys) {
            for (const [locale, strings] of Object.entries(locales)) {
              const value = strings.get(k)
              if (value !== undefined && NEEDS_ESCAPING.test(value))
                problems.push(`${locale} ${k}: ${value}`)
            }
          }
        }
      }
      expect(problems).toEqual([])
    })
  }
})
