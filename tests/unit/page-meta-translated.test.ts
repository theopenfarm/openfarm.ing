import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'

/**
 * A page's `<title>`, description and og:title come from its `title` and
 * `description` constants. A literal there ships English to the German and
 * Dutch sites, so a literal must be a `{t:...}` marker; values computed from
 * translated data (a capability name, the playground's own strings) pass.
 */
const LITERAL = /^const (title|description) = (['`])(.*)\2\s*$/gm

describe('page titles and descriptions are translated', () => {
  const views = [...new Glob('resources/views/**/*.stx').scanSync('.')].sort()

  test('the scan finds the views', () => {
    expect(views.length).toBeGreaterThan(40)
  })

  for (const view of views) {
    test(view, async () => {
      const source = await Bun.file(view).text()
      const script = source.match(/<script server>([\s\S]*?)<\/script>/)?.[1] ?? ''
      const untranslated = [...script.matchAll(LITERAL)]
        .filter(([, , , value]) => !value!.includes('{t:'))
        .map(([line]) => line.trim())
      expect(untranslated).toEqual([])
    })
  }
})
