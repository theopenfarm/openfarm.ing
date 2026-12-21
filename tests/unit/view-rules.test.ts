import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const views = [...new Bun.Glob('resources/**/*.stx').scanSync(ROOT)].sort()
  .map(path => ({ path, source: readFileSync(join(ROOT, path), 'utf8') }))

/** `path:line  text` for each line of each view that matches `pattern`. */
function offending(pattern: RegExp, keep: (match: string) => boolean = () => true): string[] {
  const hits: string[] = []
  for (const { path, source } of views) {
    source.split('\n').forEach((line, index) => {
      for (const match of line.matchAll(pattern)) {
        if (keep(match[0]))
          hits.push(`${path}:${index + 1}  ${line.trim().slice(0, 120)}`)
      }
    })
  }
  return hits
}

/**
 * Rules every template keeps. Each was once broken in one view and caught by a
 * check on that one file; these hold them across all of them.
 */
describe('view rules', () => {
  it('finds the views', () => {
    expect(views.length).toBeGreaterThan(50)
  })

  it('uses no inline event handlers, which the content security policy blocks', () => {
    // A blocked `onclick="return confirm(...)"` does nothing, so a destructive
    // button went through without asking.
    expect(offending(/\son[a-z]+\s*=\s*["']/g)).toEqual([])
  })

  it('writes no directive stx does not know, which would print as text', () => {
    // `@elsepaused` rendered both branches' text into the integrations page.
    expect(offending(/@else[A-Za-z]+/g, match => match !== '@elseif')).toEqual([])
  })

  it('reaches for no browser globals in a template, only signals and composables', () => {
    expect(offending(/\b(?:document|window)\.[A-Za-z]/g)).toEqual([])
  })
})
