import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unusedTranslationKeys } from '../../app/Commands/I18nAudit'

function project(files: Record<string, string>, english: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'openfarm-i18n-'))
  mkdirSync(join(root, 'resources/translations'), { recursive: true })
  writeFileSync(join(root, 'resources/translations/en.json'), JSON.stringify(english))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

describe('unused translation keys', () => {
  it('counts every way the app reads a key, and nothing else', () => {
    const root = project({
      'resources/views/page.stx': '<h1>{t:home.title}</h1><p>{t!:home.raw}</p><span>{t:features.{{ slug }}.name}</span>',
      'app/Support/labels.ts': 'export const label = (s: string) => `{t:groups.${s}.label}`',
      'app/Support/catalog.ts': 'const copy = localisedCopy(locale).useCases',
      'app/Commands/Og.ts': 'const title = t.footer!.blurb',
      'resources/translations/de.json': '{"home":{"orphan":"{t:home.orphan}"}}',
    }, {
      home: { title: 'T', raw: 'R', orphan: 'O' },
      features: { 'weed-control': { name: 'W' } },
      groups: { arable: { label: 'A' } },
      useCases: { maize: { name: 'M' } },
      footer: { blurb: 'B', legal: 'L' },
    })
    try {
      expect(unusedTranslationKeys(root)).toEqual(['home.orphan', 'footer.legal'])
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('finds none in the app', () => {
    expect(unusedTranslationKeys()).toEqual([])
  })
})
