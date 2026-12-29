import { describe, expect, test } from 'bun:test'
import {
  composeTreeAdoptionConfirmation,
  composeTreeJournalUpdateEmail,
  composeTreeNewSubscriberNotice,
  composeTreeShipmentDispatchedEmail,
} from '../../app/Mail/TreeAdoptionEmails'
import { DEMO_ARABLE_TREES } from '../../app/Support/content/demo-arable'
import { treeOfferingStructuredData } from '../../app/Support/structured-data'
import { formatRevenueByCurrency, formatTreeAmount } from '../../app/Support/trees/billing'
import {
  boxLabelText,
  buildInitialShipmentSchedule,
  countOpenBoxes,
  harvestMonthsText,
  readTreeOfferingInput,
  readTreeShipmentInput,
  readTreeUpdateInput,
  slugifyTreeBase,
} from '../../app/Support/trees/catalog'
import { orchardCopy } from '../../app/Support/trees/orchard-copy'
import { renderTreeTelemetrySvg } from '../../app/Support/trees/visuals'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the four example trees and their journals follow the language without replacing farm edits', () => {
  for (const tree of DEMO_ARABLE_TREES) {
    const row = { ...tree, latestUpdate: null }
    for (const locale of ['de', 'nl'] as const) {
      const copy = orchardCopy(tree, locale)!
      const localized = copy.offering(row)
      expect(localized.name).not.toBe(tree.name)
      expect(localized.story).not.toBe(tree.story)
      expect(localized.boxContents).not.toBe(tree.boxContents)
      expect(localized.harvestMonths).not.toBe(tree.harvestMonths)
      expect(copy.offering({ ...row, name: 'Custom' }).name).toBe('Custom')
      for (const entry of tree.updates) {
        expect(copy.update(entry).title).not.toBe(entry.title)
        expect(copy.update(entry).body).not.toBe(entry.body)
        expect(copy.update({ ...entry, body: 'Custom' }).body).toBe('Custom')
      }
    }
    expect(orchardCopy({ ...tree, slug: 'another-farm' }, 'de')).toBeNull()
  }
})

describe('orchard tree adoption helpers', () => {
  test('validates tree offering inputs and converts EUR prices into integer minor units', () => {
    const valid = readTreeOfferingInput(key => ({
      name: 'Valencia Orange Tree #14',
      species: 'orange',
      variety: 'Valencia Late',
      annual_price_eur: '89.50',
      currency: 'eur',
      billing_interval: 'year',
      shipments_per_year: '2',
      harvest_months: 'Nov, Feb',
      box_weight_kg: '5.5',
      box_contents: '5.5 kg tree-ripened Valencia oranges',
      capacity: '3',
      planted_year: '2016',
    } as Record<string, string>)[key])

    expect(valid).not.toBeNull()
    expect(valid!.annual_price_cents).toBe(8950)
    expect(valid!.shipments_per_year).toBe(2)
    expect(valid!.capacity).toBe(3)

    // Rejects sub-minimum price (< 5 EUR) and unknown species.
    const tooCheap = readTreeOfferingInput(key => ({
      name: 'Cheap Tree',
      species: 'orange',
      annual_price_eur: '2.00',
      shipments_per_year: '2',
      harvest_months: 'Nov',
      box_contents: '5 kg oranges',
      capacity: '1',
    } as Record<string, string>)[key])
    expect(tooCheap).toBeNull()

    const badSpecies = readTreeOfferingInput(key => ({
      name: 'Palm',
      species: 'palm',
      annual_price_eur: '50',
      shipments_per_year: '2',
      harvest_months: 'Nov',
      box_contents: '5 kg coconuts',
      capacity: '1',
    } as Record<string, string>)[key])
    expect(badSpecies).toBeNull()
  })

  test('validates seasonal tree updates and harvest shipments', () => {
    const update = readTreeUpdateInput(key => ({
      stage: 'drone_scan',
      title: 'Early summer canopy scan',
      body: 'Multispectral NDVI is uniform across the south slope.',
      canopy_health_pct: '96',
      rainfall_mm: '14.2',
      recorded_at: '2026-06-15',
    } as Record<string, string>)[key])
    expect(update).toEqual({
      stage: 'drone_scan',
      title: 'Early summer canopy scan',
      body: 'Multispectral NDVI is uniform across the south slope.',
      canopy_health_pct: 96,
      rainfall_mm: 14.2,
      recorded_at: '2026-06-15',
    })

    const shipment = readTreeShipmentInput(key => ({
      tree_adoption_id: '7',
      season_label: 'Winter Harvest - Box 1',
      status: 'packed',
      scheduled_for: 'Nov 2026',
      weight_kg: '5.1',
      carrier: 'DHL GoGreen',
      tracking_code: 'JJD001',
      notes: 'Picked at sunrise',
    } as Record<string, string>)[key])
    expect(shipment?.tree_adoption_id).toBe(7)
    expect(shipment?.status).toBe('packed')
  })

  test('builds deterministic annual shipment schedules and URL slugs', () => {
    const schedule = buildInitialShipmentSchedule(
      { shipments_per_year: 2, harvest_months: 'Nov, Feb', box_weight_kg: 5 },
      new Date('2026-05-01T00:00:00Z'),
    )
    expect(schedule).toEqual([
      { season_label: 'Box 1 of 2 (Nov 2026)', scheduled_for: 'Nov 2026', weight_kg: 5 },
      { season_label: 'Box 2 of 2 (Feb 2027)', scheduled_for: 'Feb 2027', weight_kg: 5 },
    ])

    expect(slugifyTreeBase('Valencia Orange #14', 'orange')).toBe('valencia-orange-14-orange')
    expect(formatTreeAmount(8900, 'eur')).toContain('89')
  })

  test('never plans a box in a month already past, and keeps a paid year within twelve months', () => {
    const planned = (harvest_months: string, shipments_per_year: number, from: string) =>
      buildInitialShipmentSchedule({ shipments_per_year, harvest_months }, new Date(from)).map(box => box.scheduled_for)

    // Adopting in December used to promise "Nov 2026" and "Feb 2026".
    expect(planned('Nov, Feb', 2, '2026-12-10T00:00:00Z')).toEqual(['Feb 2027', 'Nov 2027'])
    expect(planned('Oktober, März', 2, '2026-11-02T00:00:00Z')).toEqual(['März 2027', 'Oktober 2027'])
    expect(planned('mei', 1, '2026-05-31T00:00:00Z')).toEqual(['mei 2026'])
    expect(planned('Nov, Feb', 4, '2026-05-01T00:00:00Z')).toEqual(['Nov 2026', 'Nov 2026', 'Feb 2027', 'Feb 2027'])
    expect(planned('late summer', 1, '2026-05-01T00:00:00Z')).toEqual(['late summer 2026'])
  })

  test('shows a scheduled box in the reader\'s language and leaves a farmer\'s own label alone', () => {
    expect(boxLabelText('Box 1 of 2 (Nov 2026)', 'de')).toBe('Kiste 1 von 2 (November 2026)')
    expect(boxLabelText('Box 1 of 2 (Nov 2026)', 'nl')).toBe('Pakket 1 van 2 (november 2026)')
    expect(boxLabelText('Box 2 of 2 (Oct 2027)', 'de')).toBe('Kiste 2 von 2 (Oktober 2027)')
    expect(harvestMonthsText('Oct, Nov', 'de')).toBe('Oktober, November')
    expect(harvestMonthsText('März / december', 'en')).toBe('March / December')
    expect(harvestMonthsText('Mitte Oktober, nach dem ersten Frost', 'de')).toBe('Mitte Oktober, nach dem ersten Frost')
    expect(boxLabelText('Winterernte, zweite Kiste', 'nl')).toBe('Winterernte, zweite Kiste')
    expect(formatTreeAmount(8950, 'eur', 'de').replace(/\s/g, ' ')).toBe('89,50 €')
  })

  test('does not count the boxes of a cancelled adoption as open', () => {
    const boxes = [{ status: 'scheduled' }, { status: 'delivered' }] as never
    expect(countOpenBoxes([{ status: 'active', shipments: boxes }, { status: 'canceled', shipments: boxes }])).toBe(1)
  })

  test('groups annualized revenue strictly per currency without mixing currencies', () => {
    const formatted = formatRevenueByCurrency([
      { status: 'active', billingInterval: 'year', unitPriceCents: 10000, quantity: 1, currency: 'eur' },
      { status: 'active', billingInterval: 'month', unitPriceCents: 1000, quantity: 1, currency: 'usd' },
      { status: 'canceled', billingInterval: 'year', unitPriceCents: 50000, quantity: 1, currency: 'eur' },
    ])
    expect(formatted).toContain(' + ')
    expect(formatted).toContain('100')
    expect(formatted).toContain('120')
  })

  test('renders accessible SVG canopy health and rainfall telemetry without em-dashes', () => {
    const empty = renderTreeTelemetrySvg(
      [{ id: 1, treeOfferingId: 1, farmId: 1, stage: 'blossom', title: 'Bloom', body: 'Nice', canopyHealthPct: null, rainfallMm: null, recordedAt: '2026-04-01' }],
      { title: 'Telemetry', canopyLegend: 'Canopy health', rainfallLegend: 'Rainfall' },
    )
    expect(empty).toBe('')

    const svg = renderTreeTelemetrySvg(
      [
        { id: 2, treeOfferingId: 1, farmId: 1, stage: 'growing', title: 'Summer', body: 'Strong', canopyHealthPct: 95, rainfallMm: 22.5, recordedAt: '2026-06-15' },
        { id: 1, treeOfferingId: 1, farmId: 1, stage: 'blossom', title: 'Spring', body: 'Bloom', canopyHealthPct: 88, rainfallMm: 14, recordedAt: '2026-04-01' },
      ],
      { title: 'Telemetry for Valencia #14', canopyLegend: 'Canopy health', rainfallLegend: 'Rainfall' },
    )
    expect(svg).toContain('<svg ')
    expect(svg).toContain('<polyline ')
    expect(svg).toContain('<rect ')
    expect(svg).toContain('Telemetry for Valencia #14')
    expect(svg).not.toContain('—')
    expect(svg).not.toContain('–')
  })

  test('composes EN/DE/NL transactional tree emails with HTML escaping and zero em-dashes', async () => {
    for (const locale of ['en', 'de', 'nl'] as const) {
      const confirm = await composeTreeAdoptionConfirmation({
        locale,
        adopterName: 'Ada <script>alert(1)</script>',
        treeName: 'Valencia — Orange #14',
        treeSlug: 'valencia-orange-14',
        farmName: 'Finca Sol',
        cultivar: 'Valencia Late',
        certificateCode: 'OF-TREE-00014',
        quantity: 2,
        formattedPrice: 'EUR 89.00',
        billingInterval: 'year',
        shipmentsPerYear: 2,
        harvestMonths: 'Nov, Feb',
        adoptionNickname: 'Sunny',
      })
      expect(confirm.html).not.toContain('<script>')
      expect(confirm.html).toContain('&lt;script&gt;')
      expect(confirm.subject).not.toContain('—')
      expect(confirm.text).not.toContain('—')
      expect(confirm.html).not.toContain('—')
      expect(confirm.html).toContain('OF-TREE-00014')

      const notice = await composeTreeNewSubscriberNotice({
        locale,
        farmId: 4,
        farmName: 'Finca Sol',
        treeName: 'Valencia Orange #14',
        adopterName: 'Ada',
        adopterEmail: 'ada@example.com',
        certificateCode: 'OF-TREE-00014',
        quantity: 1,
        formattedPrice: 'EUR 89.00',
        billingInterval: 'year',
        shippingAddress: 'Orchard Lane 4, Berlin',
      })
      expect(notice.html).toContain('/dashboard/trees?farm=4')
      expect(notice.text).not.toContain('—')

      const shipped = await composeTreeShipmentDispatchedEmail({
        locale,
        adopterName: 'Ada',
        treeName: 'Valencia Orange #14',
        treeSlug: 'valencia-orange-14',
        farmName: 'Finca Sol',
        seasonLabel: 'Box 1 of 2 (Nov 2026)',
        boxWeightKg: 5.5,
        carrier: 'DHL GoGreen',
        trackingNumber: 'JJD00991',
        trackingUrl: 'javascript:alert(1)',
        tastingNotes: 'Bright citrus – picked at dawn',
      })
      // Unsafe javascript: URL is dropped in favor of safe /my-trees link.
      expect(shipped.html).not.toContain('javascript:')
      expect(shipped.html).toContain('/my-trees')
      expect(shipped.text).not.toContain('–')
      expect(shipped.html).toContain('JJD00991')

      const journal = await composeTreeJournalUpdateEmail({
        locale,
        adopterName: 'Ada',
        treeName: 'Valencia Orange #14',
        treeSlug: 'valencia-orange-14',
        farmName: 'Finca Sol',
        seasonLabel: 'blossom',
        title: 'Spring bloom',
        body: 'Heavy blossom across all south branches.',
        canopyHealthPct: 95,
        rainfallMm: 18,
      })
      expect(journal.html).toContain('95%')
      expect(journal.html).toContain('18 mm')
      expect(journal.text).not.toContain('—')
    }
  })

  test('emits script-safe Product + Offer JSON-LD for tree offerings', () => {
    const json = treeOfferingStructuredData({
      slug: 'valencia-orange-14',
      name: 'Valencia </script> Orange #14',
      species: 'orange',
      farmName: 'Finca Sol',
      boxContents: '5 kg organic oranges',
      annualPriceCents: 8950,
      currency: 'eur',
      remainingSpots: 3,
    })
    expect(json).not.toContain('</script>')
    expect(json).toContain('\\u003c/script>')
    const parsed = JSON.parse(json) as Array<Record<string, any>>
    expect(parsed[0]?.['@type']).toBe('Product')
    expect(parsed[0]?.offers?.price).toBe('89.50')
    expect(parsed[0]?.offers?.priceCurrency).toBe('EUR')
    expect(parsed[0]?.offers?.availability).toBe('https://schema.org/InStock')
    expect(parsed[1]?.['@type']).toBe('BreadcrumbList')
  })
})

test('end-to-end tree adoption models, migrations, billing, Stripe webhooks, tenancy and signed-in top nav', async () => {
  await runPrivateDatabaseFixture('Tree adoption', 'tests/fixtures/tree-adoption.ts', 'tree-adoption', { STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' })
}, 180_000)
