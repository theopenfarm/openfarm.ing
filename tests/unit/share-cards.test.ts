import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { features } from '../../app/Support/content/features'
import { useCases } from '../../app/Support/content/use-cases'

const LOCALES = ['en', 'de', 'nl'] as const
const MAX_OG_BYTES = 300 * 1024 // WhatsApp & messenger hard unfurl cap (300 KB)

const OVERRIDES: Record<string, string> = {
  '/login': 'account',
  '/register': 'account',
  '/account': 'account',
  '/dashboard': 'account',
}

const PAGES = [
  '/',
  '/features',
  '/use-cases',
  '/how-it-works',
  '/pricing',
  '/contact',
  '/field-report',
  '/login',
  '/register',
  '/account',
  '/dashboard',
  ...features.map(feature => `/features/${feature.slug}`),
  ...useCases.map(useCase => `/use-cases/${useCase.slug}`),
]

function cardSlug(path: string): string {
  return OVERRIDES[path] ?? (path.split('/').filter(Boolean).join('/') || 'home')
}

describe('share cards', () => {
  test('every page has a card in every locale within the 300 KB messaging budget', () => {
    const root = process.cwd()
    const missing: string[] = []
    const oversized: string[] = []

    for (const locale of LOCALES) {
      const prefix = locale === 'en' ? '' : `${locale}/`

      for (const page of PAGES) {
        const file = join(root, 'public/images/og', `${prefix}${cardSlug(page)}.jpg`)
        if (!existsSync(file)) {
          missing.push(`${locale}${page}`)
          continue
        }
        const size = statSync(file).size
        if (size === 0 || size > MAX_OG_BYTES)
          oversized.push(`${locale}${page} (${Math.round(size / 1024)} KB)`)
      }
    }

    expect(missing).toEqual([])
    expect(oversized).toEqual([])
  })

  test('the home-screen and PWA icons exist', () => {
    expect(existsSync(join(process.cwd(), 'public/apple-touch-icon.png'))).toBe(true)
    expect(existsSync(join(process.cwd(), 'public/icon-192.png'))).toBe(true)
    expect(existsSync(join(process.cwd(), 'public/icon-512.png'))).toBe(true)
  })

  test('the layout gives a crawler everything it needs', async () => {
    const layout = await Bun.file(join(process.cwd(), 'resources/views/layouts/site.stx')).text()

    for (const tag of ['og:title', 'og:description', 'og:image', 'og:image:width', 'og:image:height', 'og:url', 'twitter:image'])
      expect({ tag, present: layout.includes(tag) }).toEqual({ tag, present: true })

    expect(layout).toContain('content="summary_large_image"')
    expect(layout).toContain('{t:og.localePrefix}')
    expect(layout).toContain('{t:og.locale}')
  })
})
