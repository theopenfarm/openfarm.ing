import type { FieldReport } from '../../app/Support/catalog'
import { describe, expect, test } from 'bun:test'
import { collectCards } from '../../app/Commands/OgImages'
import { DEMO_FIELD, demoTreatedHectares } from '../../app/Support/content/demo-field'
import { features } from '../../app/Support/content/features'
import { useCases } from '../../app/Support/content/use-cases'

/**
 * The words on the share cards, without drawing them. A card is an image, so
 * an unfilled placeholder or a number in the wrong format is baked in until
 * someone notices it in a link preview.
 */
const report = { hectares: DEMO_FIELD.hectares, treatedHectares: demoTreatedHectares(), treatedPercent: 19.1 } as FieldReport

describe('og:generate card copy', () => {
  for (const locale of ['en', 'de', 'nl'] as const) {
    const cards = collectCards(locale, report, features, useCases)

    test(`${locale}: every card's words are filled in`, () => {
      expect(cards.length).toBe(8 + features.length + useCases.length)
      for (const card of cards) {
        for (const text of [card.eyebrow, card.title, card.subtitle].filter(Boolean) as string[])
          expect(text, `${locale} ${card.slug}`).not.toMatch(/\{\w+\}|undefined/)
      }
    })

    test(`${locale}: the capabilities card counts the catalog`, () => {
      expect(cards.find(card => card.slug === 'features')!.title).toContain(String(features.length))
    })

    test(`${locale}: the field report card writes its figures the reader's way`, () => {
      const subtitle = cards.find(card => card.slug === 'field-report')!.subtitle!
      const separator = locale === 'en' ? '.' : ','
      const treated = report.treatedHectares.toFixed(2).replace(/0+$/, '').replace(/\.$/, '').replace('.', separator)
      expect(subtitle).toContain(treated)
      expect(subtitle).toContain(String(report.hectares).replace('.', separator))
    })
  }
})
