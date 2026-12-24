import { describe, expect, test } from 'bun:test'
import { formatRevenueByCurrency, formatTreeAmount } from '../../app/Support/trees/billing'
import {
  buildInitialShipmentSchedule,
  readTreeOfferingInput,
  readTreeShipmentInput,
  readTreeUpdateInput,
  slugifyTreeBase,
} from '../../app/Support/trees/catalog'
import { renderTreeTelemetrySvg } from '../../app/Support/trees/visuals'
import { runPrivateDatabaseFixture } from '../support/private-database'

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
      { season_label: 'Box 2 of 2 (Feb 2026)', scheduled_for: 'Feb 2026', weight_kg: 5 },
    ])

    expect(slugifyTreeBase('Valencia Orange #14', 'orange')).toBe('valencia-orange-14-orange')
    expect(formatTreeAmount(8900, 'eur')).toContain('89')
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
})

test('end-to-end tree adoption models, migrations, billing, Stripe webhooks, tenancy and signed-in top nav', async () => {
  await runPrivateDatabaseFixture('Tree adoption', 'tests/fixtures/tree-adoption.ts', 'tree-adoption')
}, 180_000)
