import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { unbalancedTags } from '../support/html-balance'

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
    // `@else-@endif` printed itself into the portfolio table.
    expect(offending(/@else[^\sA-Za-z{<(]/g)).toEqual([])
  })

  it('reaches for no browser globals in a template, only signals and composables', () => {
    expect(offending(/\b(?:document|window)\.[A-Za-z]/g)).toEqual([])
  })

  it('closes every element it opens, and nothing else', () => {
    // One stray `</div>` threw the rest of the security console out of its
    // layout, only while an incident was open.
    const problems = views.flatMap(({ path, source }) =>
      unbalancedTags(source.replace(/\{\{[\s\S]*?\}\}|\{!![\s\S]*?!!\}/g, '')).map(problem => `${path} ${problem}`))
    expect(problems).toEqual([])
  })

  it('tells a screen reader which row a repeated console button belongs to', () => {
    // Ten buttons that all say "Cancel" cannot be told apart in a list of buttons.
    const unnamed: string[] = []
    for (const { path, source } of views.filter(view => /views\/dashboard(?:\/|\.stx)/.test(view.path))) {
      let depth = 0
      source.split('\n').forEach((line, index, lines) => {
        depth += (line.match(/@foreach\b/g)?.length ?? 0) - (line.match(/@endforeach\b/g)?.length ?? 0)
        const opened = depth > 0 && /<(?:button|summary)\b/.test(line) ? lines.slice(index, index + 3).join(' ') : ''
        if (opened && !/aria-(?:label|labelledby|describedby)=/.test(opened.slice(opened.search(/<(?:button|summary)\b/))))
          unnamed.push(`${path}:${index + 1}  ${line.trim().slice(0, 120)}`)
      })
    }
    expect(unnamed).toEqual([])
  })
})
