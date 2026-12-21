import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyResponseHeaders } from '@stacksjs/server'
import serverConfig from '../../config/server'

const ROOT = process.cwd()
const rules = serverConfig.headers as Record<string, Record<string, string>>

function headersFor(path: string, init: ResponseInit = {}): Headers {
  const response = new Response('', init)
  return (applyResponseHeaders(new Request(`https://openfarm.ing${path}`), response, rules) ?? response).headers
}

describe('path header rules', () => {
  it('only uses patterns the server can match', () => {
    // The server matches exactly, or as a prefix for a trailing `/*`. Anything
    // else (`/**`, a `*` mid-path) silently matches nothing.
    for (const pattern of Object.keys(rules)) {
      expect(pattern.startsWith('/'), pattern).toBe(true)
      expect(pattern.replace(/\/\*$/, '').includes('*'), pattern).toBe(false)
    }
  })

  it('keeps private pages out of every cache, in every language', () => {
    for (const path of ['/dashboard/fields', '/de/dashboard/fields', '/nl/account/security', '/two-factor/setup'])
      expect(headersFor(path).get('cache-control'), path).toBe('private, no-store')
    for (const path of ['/rescue/abc', '/de/rescue/abc', '/nl/emergency/abc']) {
      const headers = headersFor(path)
      expect(headers.get('cache-control'), path).toBe('private, no-store, max-age=0')
      expect(headers.get('x-robots-tag'), path).toBe('noindex, nofollow, noarchive')
      expect(headers.get('referrer-policy'), path).toBe('no-referrer')
    }
  })

  it('leaves each API action its own Cache-Control', () => {
    const headers = headersFor('/api/features', { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=3600' } })
    expect(headers.get('cache-control')).toBe('public, max-age=300, s-maxage=3600')
    expect(headers.get('cross-origin-resource-policy')).toBe('same-origin')
  })

  it('never makes a missing asset cacheable', () => {
    for (const path of ['/fonts/satoshi/missing.woff2', '/images/og/missing.jpg'])
      expect(headersFor(path, { status: 404 }).get('cache-control'), path).toBeNull()
  })
})

describe('font files', () => {
  const directory = join(ROOT, 'public/fonts/satoshi')
  const fonts = readdirSync(directory).filter(name => name.endsWith('.woff2'))

  it('carry the hash of their content in the name, so stx can cache them for a year', () => {
    expect(fonts.length).toBeGreaterThan(0)
    for (const name of fonts) {
      const hash = createHash('sha256').update(readFileSync(join(directory, name))).digest('hex').slice(0, 10)
      expect(name, `rename it to ${name.replace(/(\.[0-9a-f]{10})?\.woff2$/, `.${hash}.woff2`)}`).toEndWith(`.${hash}.woff2`)
    }
  })

  it('are referenced by the names they have', () => {
    for (const file of ['public/site.css', 'config/docs.ts', 'resources/views/layouts/site.stx', 'public/sw.js']) {
      const references = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/\/fonts\/satoshi\/([^'")\s]+)/g)].map(match => match[1]!)
      expect(references.length, file).toBeGreaterThan(0)
      for (const reference of references)
        expect(fonts, `${file} names ${reference}`).toContain(reference)
    }
  })
})
