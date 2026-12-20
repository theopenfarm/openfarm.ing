import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()

// Everything a visitor, farmer or reader of the docs can see: every template,
// every translation, the emails, the docs site, the authored catalog and the
// README. Globbed rather than listed, so a new page is covered the day it lands.
const USER_FACING = [
  'resources/**/*.stx',
  'resources/translations/*.json',
  'resources/emails/**/*',
  'app/Mail/*.ts',
  'app/Support/content/*.ts',
  'docs/**/*.md',
  'README.md',
]

function userFacingFiles(): string[] {
  const files = new Set<string>()
  for (const pattern of USER_FACING) {
    for (const file of new Bun.Glob(pattern).scanSync(ROOT))
      files.add(file)
  }
  return [...files].sort()
}

describe('Docs, UI copy hygiene, and PWA offline safety', () => {
  it('contains zero em-dashes or separator en-dashes in any user-facing view, string, email or doc', () => {
    const files = userFacingFiles()
    expect(files.length).toBeGreaterThan(100)
    for (const rel of files) {
      const content = readFileSync(join(ROOT, rel), 'utf8')
      expect(content.includes('\u2014'), `${rel} must not contain an em-dash`).toBe(false)
      expect(content.includes('\u2013'), `${rel} must not contain a separator en-dash`).toBe(false)
    }
  })

  // Copy is also built in code: herding summaries, incident and webhook
  // messages, the site chrome script. The check reads what the transpiler
  // emits, which keeps every string and drops the comments nobody sees.
  it('puts no em-dash or separator en-dash in a string built in code', () => {
    const transpilers = { ts: new Bun.Transpiler({ loader: 'ts' }), js: new Bun.Transpiler({ loader: 'js' }) }
    const files = new Set<string>()
    for (const pattern of ['app/**/*.ts', 'routes/**/*.ts', 'resources/**/*.ts', 'public/*.js']) {
      for (const file of new Bun.Glob(pattern).scanSync(ROOT))
        files.add(file)
    }
    expect(files.size).toBeGreaterThan(200)
    for (const rel of files) {
      const source = readFileSync(join(ROOT, rel), 'utf8')
      if (!/[\u2013\u2014]/.test(source))
        continue
      const emitted = transpilers[rel.endsWith('.js') ? 'js' : 'ts'].transformSync(source)
      expect(/[\u2013\u2014]/.test(emitted), `${rel} builds a string with an em-dash or en-dash`).toBe(false)
    }
  })

  it('ships a valid PWA webmanifest with field shortcuts', () => {
    const raw = readFileSync(join(ROOT, 'public/manifest.webmanifest'), 'utf8')
    const manifest = JSON.parse(raw) as {
      name: string
      shortcuts?: Array<{ name: string, url: string }>
    }
    expect(manifest.name).toBe('Open Farming')
    expect(Array.isArray(manifest.shortcuts)).toBe(true)
    expect(manifest.shortcuts!.some(s => s.url === '/dashboard/security')).toBe(true)
    expect(manifest.shortcuts!.some(s => s.url === '/dashboard/fleet')).toBe(true)
  })

  it('ships a field Service Worker that strictly bypasses /api/ and authenticated farmer routes', () => {
    const sw = readFileSync(join(ROOT, 'public/sw.js'), 'utf8')
    expect(sw).toContain("'/api/'")
    expect(sw).toContain("'/dashboard'")
    expect(sw).toContain("'/account'")
    expect(sw).toContain("'/rescue'")
    expect(sw).toContain("if (req.method !== 'GET')")
  })

  it('ships an RFC 9116 compliant /.well-known/security.txt with valid HTTPS canonical and unexpired window', () => {
    const raw = readFileSync(join(ROOT, 'public/.well-known/security.txt'), 'utf8')
    expect(raw).toMatch(/^Contact:\s*(?:mailto:|https:\/\/)/im)
    expect(raw).toMatch(/^Canonical:\s*https:\/\//im)
    const expMatch = /^Expires:\s*(.+)$/im.exec(raw)
    expect(expMatch).not.toBeNull()
    const expMs = Date.parse(expMatch![1]!.trim())
    expect(Number.isFinite(expMs)).toBe(true)
    const daysLeft = (expMs - Date.now()) / 86_400_000
    expect(daysLeft).toBeGreaterThan(0)
    expect(daysLeft).toBeLessThanOrEqual(366)
  })
})
