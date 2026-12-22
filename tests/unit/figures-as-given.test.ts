import { describe, expect, it } from 'bun:test'
import { evaluateBiodiversityHedgerow } from '../../app/Support/agronomy/biodiversity-hedgerow'
import { evaluateDecarbonizationScope3 } from '../../app/Support/agronomy/decarbonization-scope3'
import { evaluateLandValuation } from '../../app/Support/agronomy/land-valuation'
import { evaluateSugarBeetClamp } from '../../app/Support/agronomy/sugar-beet-clamp'
import { evaluateDriftBufferZones } from '../../app/Support/geospatial/buffer-zones'

// Each evaluation works on the figures it is given. A figure out of range is
// refused; one in range is never raised to a more convenient value first.
describe('evaluations use the figures as given', () => {
  it('values a small, poor parcel as it is', () => {
    const land = evaluateLandValuation({
      hectares: 0.05,
      bodenpunkte: 5,
      regionalBodenrichtwertEurPerM2: 0.3,
      hasIrrigationRight: false,
      hasAgriPvOrWindPotential: false,
      expectedNetContributionMarginEurPerHa: 800,
      askingRentEurPerHa: 300,
    })
    // 0.3 EUR/m2 is 3,000 EUR/ha, scaled for 5 soil points rather than 10.
    expect(land.estimatedValueEurPerHa).toBe(2045)
    expect(land.totalParcelValueEur).toBe(102)
  })

  it('takes the whole tare off and loads the trucks that exist', () => {
    const beet = evaluateSugarBeetClamp({
      grossBeetTonnes: 100,
      dirtTarePct: 40,
      sugarContentPct: 17,
      clampCoreTempC: 5,
      forecastMinAirTempC: 2,
      daysInClamp: 10,
      fleeceCoverDeployed: false,
      cercosporaInfectedLeavesPct: 2,
      truckPayloadTonnes: 10,
    })
    expect(beet.cleanBeetTonnes).toBe(60)
    expect(beet.requiredTruckloads).toBe(10)
    const muddy = evaluateSugarBeetClamp({ grossBeetTonnes: 100, dirtTarePct: 100, sugarContentPct: 17, clampCoreTempC: 5, forecastMinAirTempC: 2, daysInClamp: 10, fleeceCoverDeployed: false, cercosporaInfectedLeavesPct: 2, truckPayloadTonnes: 25 })
    expect(muddy.cleanBeetTonnes).toBe(0)
    expect(muddy.alerts[0]).toContain('Invalid')
  })

  it('measures a small farm\'s habitat share against its own area, and a pruning month as given', () => {
    const small = evaluateBiodiversityHedgerow({
      arableHectares: 0.3,
      nonProductiveFlowerStripAndHedgeHa: 0.01,
      maxDistanceBetweenHabitatsM: 100,
      plannedPruningMonth: 11,
      pruningScope: 'heavy_coppice_or_removal',
    })
    expect(small.nonProductiveSharePct).toBe(3.33)
    // Late February is not rounded into March, nor anything else guessed.
    const fractional = evaluateBiodiversityHedgerow({ arableHectares: 100, nonProductiveFlowerStripAndHedgeHa: 3, maxDistanceBetweenHabitatsM: 100, plannedPruningMonth: 2.6, pruningScope: 'heavy_coppice_or_removal' })
    expect(fractional.advisories[0]).toContain('Invalid')
  })

  it('divides emissions by the output actually produced, and refuses an HVO share over 100 %', () => {
    const base = {
      commodity: 'wheat_tonnes' as const,
      annualOutputTonnes: 0.05,
      dieselLitersPerYear: 10,
      hvo100SharePct: 0,
      electricTractorKwhPerYear: 0,
      gridEmissionFactorGCo2PerKwh: 0,
      syntheticNitrogenKgPerYear: 0,
      entericMethaneTonnesCo2e: 0,
      purchasedFeedScope3TonnesCo2e: 0,
      processorBonusEurPerTonne: 12,
    }
    const tiny = evaluateDecarbonizationScope3(base)
    expect(tiny.carbonIntensityKgCo2ePerTonne).toBe(536) // 10 l of diesel at 2.68 kg over 50 kg of grain
    const overHvo = evaluateDecarbonizationScope3({ ...base, annualOutputTonnes: 1000, hvo100SharePct: 120 })
    expect(overHvo.eligibleForLowCarbonBonus).toBe(false)
    expect(overHvo.totalTonnesCo2e).toBe(0)
  })
})

describe('drift buffers measure the whole waterway', () => {
  const field: [number, number][] = [[12.0, 48.0], [12.004, 48.0], [12.004, 48.003], [12.0, 48.003]]
  // About 5 m north of the field's top edge, running well past both ends.
  const stream: [number, number][] = [[11.99, 48.003045], [12.01, 48.003045]]

  it('finds the stretch of a stream that runs along the field, not only its first mapped point', () => {
    const asPoint = evaluateDriftBufferZones(field, [{ id: 's', label: 'Mühlbach', kind: 'waterway', coordinates: stream[0]! }])
    expect(asPoint.minimumDistanceMeters).toBeGreaterThan(700)
    const asLine = evaluateDriftBufferZones(field, [{ id: 's', label: 'Mühlbach', kind: 'waterway', geometry: { type: 'LineString', coordinates: stream } }])
    expect(asLine.minimumDistanceMeters).toBeGreaterThan(4)
    expect(asLine.minimumDistanceMeters).toBeLessThan(6)
    expect(asLine.compliant).toBe(false)
  })

  it('reads a ditch across the field, or a pond over its corner, as no distance at all', () => {
    const ditch = evaluateDriftBufferZones(field, [{ id: 'd', label: 'Graben', kind: 'waterway', geometry: { type: 'LineString', coordinates: [[12.002, 47.99], [12.002, 48.01]] } }])
    expect(ditch.minimumDistanceMeters).toBe(0)
    const pond = evaluateDriftBufferZones(field, [{ id: 'p', label: 'Teich', kind: 'waterway', geometry: { type: 'Polygon', coordinates: [[[12.0035, 48.0025], [12.006, 48.0025], [12.006, 48.006], [12.0035, 48.006]]] } }])
    expect(pond.minimumDistanceMeters).toBe(0)
    const broken = evaluateDriftBufferZones(field, [{ id: 'x', label: 'X', kind: 'waterway', geometry: { type: 'LineString', coordinates: [[12.0, 48.0]] } }])
    expect(broken.compliant).toBe(false)
  })
})
