import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Every `?e=` and `?ok=` code an action redirects with is read by the page it
 * lands on. A code the page does not know shows the farmer nothing at all, so
 * a refused write looks exactly like one that worked.
 */
const ROOT = join(import.meta.dir, '../..')

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory())
      yield* sources(path)
    else if (path.endsWith('.ts'))
      yield path
  }
}

function viewFor(path: string): string | null {
  const base = path === '/' ? 'index' : path.replace(/^\//, '')
  for (const candidate of [`resources/views/${base}.stx`, `resources/views/${base}/index.stx`]) {
    if (existsSync(join(ROOT, candidate)))
      return candidate
  }
  return null
}

const redirects: Array<{ action: string, path: string, kind: 'e' | 'ok', code: string }> = []
for (const file of sources(join(ROOT, 'app/Actions'))) {
  const source = readFileSync(file, 'utf8')
  for (const match of source.matchAll(/['`](\/[a-z\-\/]*)\?(?:farm=\$\{[^}]+\}&)?(e|ok)=([a-z_]+)(?=[&#'`])/g))
    redirects.push({ action: file.slice(ROOT.length + 1), path: match[1]!, kind: match[2] as 'e' | 'ok', code: match[3]! })
}

describe('redirect notices', () => {
  it('finds the redirects it checks', () => {
    expect(redirects.length).toBeGreaterThan(80)
  })

  it('lands every code on a page that reads it', () => {
    const unread: string[] = []
    for (const { action, path, kind, code } of redirects) {
      const view = viewFor(path)
      if (!view) {
        unread.push(`${action}: ${path} has no view`)
        continue
      }
      const source = readFileSync(join(ROOT, view), 'utf8')
      const read = new RegExp(`(['"\`])${code}\\1|\\b${code}\\s*:|${kind}=${code}\\b`).test(source)
      if (!read)
        unread.push(`${action}: ${path}?${kind}=${code} is not read by ${view}`)
    }
    expect([...new Set(unread)].sort()).toEqual([])
  })
})
