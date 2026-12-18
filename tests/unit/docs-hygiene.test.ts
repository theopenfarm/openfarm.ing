import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()

const HYGIENE_FILES = [
  'docs/guide/farm-security.md',
  'docs/guide/cyber-physical-security.md',
  'docs/guide/agronomy-compliance.md',
  'docs/guide/integrations.md',
  'docs/guide/operations.md',
  'docs/guide/api.md',
  'docs/guide/dashboard.md',
  'resources/views/dashboard/security.stx',
  'resources/views/dashboard/sustainability.stx',
  'resources/views/dashboard/fleet.stx',
  'resources/views/dashboard/fields.stx',
  'resources/views/dashboard/team.stx',
  'resources/views/dashboard/integrations.stx',
  'resources/views/dashboard/portfolio.stx',
  'resources/views/dashboard/detections.stx',
  'resources/views/dashboard/flights.stx',
  'resources/views/account.stx',
  'resources/views/playground/security.stx',
  'resources/views/playground/agronomy.stx',
  'resources/views/api-docs.stx',
  'resources/views/rescue/[token].stx',
  'resources/native/mobile/Herding.stx',
  'resources/native/mobile/Fleet.stx',
]

describe('Docs, UI copy hygiene, and PWA offline safety', () => {
  it('contains zero em-dashes or separator en-dashes in user-facing security, agronomy, and fleet views/docs', () => {
    for (const rel of HYGIENE_FILES) {
      const content = readFileSync(join(ROOT, rel), 'utf8')
      expect(content.includes('\u2014'), `${rel} must not contain an em-dash`).toBe(false)
      expect(content.includes('\u2013'), `${rel} must not contain a separator en-dash`).toBe(false)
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
