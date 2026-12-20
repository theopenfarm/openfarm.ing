import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { DEMO_FARM, DEMO_FIELD, demoDetections, demoTreatedHectares, demoZones } from '../../app/Support/content/demo-field'
import { featureCategories, features } from '../../app/Support/content/features'
import { useCases } from '../../app/Support/content/use-cases'

/**
 * Markdown cannot read the catalog, so the docs and the README write its
 * counts and the demonstration field's figures out by hand. Each statement
 * below is read back and compared with what the code produces, so changing
 * the catalog or the generator fails here with the lines to update, rather
 * than leaving the docs quietly wrong.
 */

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** "Twenty-one" or "21" as a number; NaN for anything else. */
function countWord(text: string): number {
  const word = text.trim().toLowerCase()
  if (/^\d+$/.test(word))
    return Number(word)
  if (UNITS.includes(word))
    return UNITS.indexOf(word)
  const [tens, unit] = word.split('-')
  const tensValue = TENS.indexOf(tens ?? '')
  if (tensValue < 2)
    return Number.NaN
  if (unit === undefined)
    return tensValue * 10
  const unitValue = UNITS.indexOf(unit)
  return unitValue > 0 && unitValue < 10 ? tensValue * 10 + unitValue : Number.NaN
}

const detections = demoDetections()
const zones = demoZones(detections)
const treated = demoTreatedHectares(zones)
const round = (value: number, digits: number) => Number(value.toFixed(digits))
const tally = (values: string[]) => values.reduce((counts, value) => counts.set(value, (counts.get(value) ?? 0) + 1), new Map<string, number>())
const species = tally(detections.map(d => d.label))
const severity = tally(detections.map(d => d.severity))

const DEMO = {
  detections: detections.length,
  zones: zones.length,
  treated,
  hectares: DEMO_FIELD.hectares,
  untreated: round(DEMO_FIELD.hectares - treated, 2),
  treatedPercent: round((treated / DEMO_FIELD.hectares) * 100, 1),
  meanConfidence: round((detections.reduce((sum, d) => sum + d.confidence, 0) / detections.length) * 100, 1),
}

const MODELS = readdirSync('app/Models').filter(file => file.endsWith('.ts')).length
const CATEGORIES = Object.keys(featureCategories).length
const SEGMENTS = new Set(useCases.map(u => u.segment)).size

interface Statement {
  file: string
  /** Named groups are the figures; each must equal `expected[name]`. */
  pattern: RegExp
  expected: Record<string, number>
}

const STATEMENTS: Statement[] = [
  // The catalog.
  { file: 'docs/features/index.md', pattern: /^(?<features>[\w-]+) capabilities in (?<categories>[\w-]+) groups/m, expected: { features: features.length, categories: CATEGORIES } },
  { file: 'docs/use-cases/index.md', pattern: /^(?<useCases>[\w-]+) operations in (?<segments>[\w-]+) segments/m, expected: { useCases: useCases.length, segments: SEGMENTS } },
  { file: 'docs/guide/interface.md', pattern: /seen from (?<useCases>[\w-]+) different seats, grouped into the (?<segments>[\w-]+)/, expected: { useCases: useCases.length, segments: SEGMENTS } },
  { file: 'README.md', pattern: /(?<models>[\w-]+) models:/, expected: { models: MODELS } },
  { file: 'docs/guide/api.md', pattern: /`useCases` array \(between (?<fewest>[\w-]+) and (?<most>[\w-]+) of them/, expected: { fewest: Math.min(...features.map(f => f.useCases.length)), most: Math.max(...features.map(f => f.useCases.length)) } },
  { file: 'docs/guide/architecture.md', pattern: /\| (?<models>[\w-]+) models:/, expected: { models: MODELS } },
  { file: 'docs/guide/architecture.md', pattern: /^(?<models>[\w-]+) models\. /m, expected: { models: MODELS } },

  // The demonstration field.
  { file: 'README.md', pattern: /\*\*(?<treated>[\d.]+) of (?<hectares>[\d.]+) hectares\*\*/, expected: { treated: DEMO.treated, hectares: DEMO.hectares } },
  { file: 'README.md', pattern: /(?<detections>\d+) detections cluster into (?<zones>\d+) treatment zones/, expected: { detections: DEMO.detections, zones: DEMO.zones } },
  { file: 'docs/guide/introduction.md', pattern: /a (?<hectares>[\d.]+)\s+hectare block of winter wheat, (?<detections>\d+) weed detections cluster into (?<zones>\d+) treatment\s+zones, and the prescription switches the boom on over (?<treated>[\d.]+) hectares\. The other\s+(?<untreated>[\d.]+) hectares/, expected: { hectares: DEMO.hectares, detections: DEMO.detections, zones: DEMO.zones, treated: DEMO.treated, untreated: DEMO.untreated } },
  { file: 'docs/guide/introduction.md', pattern: /showing (?<treated>[\d.]+) ha treated and (?<untreated>[\d.]+) ha left alone/, expected: { treated: DEMO.treated, untreated: DEMO.untreated } },
  { file: 'docs/guide/interface.md', pattern: /dots are the (?<detections>\d+) detections/, expected: { detections: DEMO.detections } },
  { file: 'docs/guide/interface.md', pattern: /\*\*Treated: (?<treated>[\d.]+) ha, Left alone: (?<untreated>[\d.]+) ha\*\*/, expected: { treated: DEMO.treated, untreated: DEMO.untreated } },
  { file: 'docs/guide/interface.md', pattern: /then the (?<detections>\d+) detections/, expected: { detections: DEMO.detections } },
  { file: 'docs/guide/interface.md', pattern: /(?<treatedPercent>[\d.]+)% treated share, (?<zones>\d+) zones, (?<detections>\d+) detections, (?<meanConfidence>[\d.]+)% mean confidence/, expected: { treatedPercent: DEMO.treatedPercent, zones: DEMO.zones, detections: DEMO.detections, meanConfidence: DEMO.meanConfidence } },
  { file: 'docs/guide/field-map.md', pattern: /(?<treatedPercent>[\d.]+)% treated share, (?<zones>\d+) treatment zones, (?<detections>\d+) detections, (?<meanConfidence>[\d.]+)% mean confidence/, expected: { treatedPercent: DEMO.treatedPercent, zones: DEMO.zones, detections: DEMO.detections, meanConfidence: DEMO.meanConfidence } },
  { file: 'docs/guide/testing.md', pattern: /asserts (?<detections>\d+) detections, (?<zones>\d+) zones and\s+(?<treated>[\d.]+) treated hectares/, expected: { detections: DEMO.detections, zones: DEMO.zones, treated: DEMO.treated } },
  { file: 'docs/guide/commands.md', pattern: /(?<detections>\d+) detections and the prescription/, expected: { detections: DEMO.detections } },
  { file: 'docs/features/targeted-weed-control.md', pattern: /On the demonstration field: (?<detections>\d+) detections, (?<zones>\d+) zones, (?<treated>[\d.]+) of (?<hectares>[\d.]+) hectares/, expected: { detections: DEMO.detections, zones: DEMO.zones, treated: DEMO.treated, hectares: DEMO.hectares } },
  { file: 'docs/features/targeted-weed-control.md', pattern: /then (?<detections>\d+) detections, then the grid/, expected: { detections: DEMO.detections } },
  { file: 'docs/features/targeted-weed-control.md', pattern: /grid over (?<hectares>[\d.]+) ha/, expected: { hectares: DEMO.hectares } },
  { file: 'docs/guide/content.md', pattern: /\| Field \| Lindenbach Nord, winter wheat, (?<hectares>[\d.]+) ha \|/, expected: { hectares: DEMO.hectares } },
  { file: 'docs/guide/content.md', pattern: /\| Farm \| Hofgut Lindenbach, Niederbayern, (?<farm>[\d.]+) ha \|/, expected: { farm: DEMO_FARM.hectares } },
  { file: 'docs/guide/content.md', pattern: /\| Detections \| (?<detections>\d+) \|/, expected: { detections: DEMO.detections } },
  { file: 'docs/guide/content.md', pattern: /\| Species \| Blackgrass (?<blackgrass>\d+), Chickweed (?<chickweed>\d+), Cleavers (?<cleavers>\d+), Charlock (?<charlock>\d+) \|/, expected: { blackgrass: species.get('Blackgrass') ?? 0, chickweed: species.get('Chickweed') ?? 0, cleavers: species.get('Cleavers') ?? 0, charlock: species.get('Charlock') ?? 0 } },
  { file: 'docs/guide/content.md', pattern: /\| Severity \| (?<low>\d+) low, (?<medium>\d+) medium, (?<high>\d+) high \|/, expected: { low: severity.get('low') ?? 0, medium: severity.get('medium') ?? 0, high: severity.get('high') ?? 0 } },
  { file: 'docs/guide/content.md', pattern: /\| Treatment zones \| (?<zones>\d+) \|/, expected: { zones: DEMO.zones } },
  { file: 'docs/guide/content.md', pattern: /\| Treated area \| (?<treated>[\d.]+) ha, (?<treatedPercent>[\d.]+)% of the field \|/, expected: { treated: DEMO.treated, treatedPercent: DEMO.treatedPercent } },
]

describe('the docs state the numbers the code produces', () => {
  test('number words read as numbers', () => {
    expect([countWord('Twenty-one'), countWord('sixteen'), countWord('twenty'), countWord('23'), countWord('twenty-zero')]).toEqual([21, 16, 20, 23, Number.NaN])
  })

  for (const statement of STATEMENTS) {
    test(`${statement.file}: ${statement.pattern.source.slice(0, 60)}`, () => {
      const match = readFileSync(statement.file, 'utf8').match(statement.pattern)
      expect(match?.groups, `the statement is no longer in ${statement.file}; update this test with its new wording`).toBeDefined()
      const stated = Object.fromEntries(Object.keys(statement.expected).map(name => [name, countWord(match!.groups![name] ?? '') || Number(match!.groups![name])]))
      expect(stated).toEqual(statement.expected)
    })
  }
})
