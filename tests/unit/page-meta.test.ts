import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { features } from '../../app/Support/content/features'
import { useCases } from '../../app/Support/content/use-cases'
import { localizedPageMeta, localizedScenario } from '../../app/Support/herding/i18n'
import { scenarios } from '../../app/Support/herding/scenarios'
import { META_DESCRIPTION_MAX, META_TITLE_MAX, metaDescription, metaTitle } from '../../app/Support/page-meta'
import { SECURITY_SCENARIOS } from '../../app/Support/security/playground'
import { translateTokens } from '../../app/Support/translations'

const LOCALES = ['en', 'de', 'nl'] as const
const translations = Object.fromEntries(LOCALES.map(locale => [locale, JSON.parse(readFileSync(join(process.cwd(), `resources/translations/${locale}.json`), 'utf8'))]))

describe('metaDescription', () => {
  it('leaves a description that fits alone', () => {
    expect(metaDescription('  Short and   sweet. ')).toBe('Short and sweet.')
  })

  it('keeps the leading whole sentences that fit', () => {
    const first = 'A'.repeat(90).concat('.')
    const second = 'Second sentence goes here.'
    const third = 'B'.repeat(80).concat('.')
    expect(metaDescription(`${first} ${second} ${third}`)).toBe(`${first} ${second}`)
  })

  it('does not end a sentence at an abbreviation', () => {
    const text = `Pflanzenschutz, z. B. Fungizide, wird ${'sehr '.repeat(30)}genau dosiert. Zweiter Satz.`
    const result = metaDescription(text)
    expect(result.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
    expect(result.endsWith('…')).toBe(true)
    expect(result).not.toBe('Pflanzenschutz, z.')
  })

  it('does not end a sentence before a numbered reference', () => {
    const text = `Erasure under GDPR Art. 17 removes the account and its sessions. ${'More detail follows here. '.repeat(8)}`
    expect(metaDescription(text).startsWith('Erasure under GDPR Art. 17 removes the account and its sessions.')).toBe(true)
  })

  it('cuts one overlong sentence at a whole word', () => {
    const result = metaDescription(`${'word '.repeat(60)}end.`)
    expect(result.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
    expect(result).toEndWith('word…')
  })
})

describe('translateTokens', () => {
  it('resolves catalog tokens in the given language and leaves unknown ones', () => {
    expect(translateTokens('{t:pageMeta.homeTitle}', 'de')).toBe(translations.de.pageMeta.homeTitle)
    expect(translateTokens('x {t:no.such.key} y', 'en')).toBe('x {t:no.such.key} y')
  })
})

describe('metaTitle', () => {
  it('adds the site name only when it fits', () => {
    expect(metaTitle('Short subject')).toBe('Short subject - Open Farming')
    const long = 'A subject that is already fifty characters long ok'
    expect(metaTitle(long)).toBe(long)
  })
})

describe('page titles and descriptions fit a search result', () => {
  it('in the authored page meta', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(translations[locale].pageMeta as Record<string, string>)) {
        // Placeholders stand for short figures (98 detections, 4.71 hectares).
        const rendered = value.replace(/\{\w+\}/g, '0000')
        const max = key.endsWith('Title') ? META_TITLE_MAX : META_DESCRIPTION_MAX
        expect(rendered.length, `${locale} pageMeta.${key}`).toBeLessThanOrEqual(max)
      }
    }
  })

  it('on every herding and security scenario page', () => {
    for (const locale of LOCALES) {
      for (const world of scenarios) {
        const copy = localizedScenario(world.slug, world.name, world.brief, locale)
        const meta = localizedPageMeta(locale, copy.name, copy.brief)
        expect(meta.title.length, `${locale} herding ${world.slug}`).toBeLessThanOrEqual(META_TITLE_MAX)
        expect(meta.description.length, `${locale} herding ${world.slug}`).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
      }
      const securityCopy = translations[locale].securityScenarios as Record<string, { name: string, brief: string } | undefined>
      for (const scenario of SECURITY_SCENARIOS) {
        const copy = securityCopy[scenario.slug] ?? scenario
        expect(metaTitle(copy.name).length, `${locale} security ${scenario.slug}`).toBeLessThanOrEqual(META_TITLE_MAX)
        expect(metaDescription(copy.brief).length, `${locale} security ${scenario.slug}`).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
      }
      // The detail pages build theirs from the catalog's tokens, as here.
      for (const [namespace, entries] of [['features', features], ['useCases', useCases]] as const) {
        for (const entry of entries) {
          const name = translateTokens(`{t:${namespace}.${entry.slug}.name}`, locale)
          const summary = translateTokens(`{t:${namespace}.${entry.slug}.summary}`, locale)
          expect(name, `${locale} ${namespace}.${entry.slug}.name`).not.toStartWith('{t:')
          expect(metaTitle(name).length, `${locale} ${namespace} ${entry.slug}`).toBeLessThanOrEqual(META_TITLE_MAX)
          expect(metaDescription(summary).length, `${locale} ${namespace} ${entry.slug}`).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
        }
      }
      const herdingIndex = localizedPageMeta(locale)
      expect(herdingIndex.title.length, `${locale} herding index`).toBeLessThanOrEqual(META_TITLE_MAX)
      expect(herdingIndex.description.length, `${locale} herding index`).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
    }
  })
})
