import type { SlurrySpreadingInput } from '../../app/Support/agronomy/slurry-spreading'
import { describe, expect, it } from 'bun:test'
import { SlurrySpreadingAction } from '../../app/Actions/Agronomy/Wave10AgronomyAction'
import { evaluateSlurrySpreadingGate } from '../../app/Support/agronomy/slurry-spreading'
import { callAction } from '../support/call-action'

const spring: SlurrySpreadingInput = {
  dateIso: '2026-04-12T08:00:00Z',
  landCover: 'bare_arable',
  applicationMethod: 'direct_injection',
  nRateKgHa: 70,
  soilFrozen: false,
  snowCovered: false,
  waterlogged: false,
  slopePercent: 2,
  distanceToWaterwayM: 25,
  nitratePollutedArea: false,
  lastMainCropHarvestDateIso: '2025-08-02',
  crop: 'spring_sown_crop',
}
const rape: SlurrySpreadingInput = {
  ...spring,
  dateIso: '2026-08-28T08:00:00Z',
  lastMainCropHarvestDateIso: '2026-07-28',
  crop: 'winter_rape',
  sowingDateIso: '2026-08-30',
  nRateKgHa: 55,
  ammoniumNRateKgHa: 28,
  autumnNitrogenNeedDocumented: true,
}
const grass: SlurrySpreadingInput = {
  ...spring,
  landCover: 'permanent_grassland',
  applicationMethod: 'trailing_shoe',
  lastMainCropHarvestDateIso: undefined,
  crop: undefined,
}
const gate = (base: SlurrySpreadingInput, change: Partial<SlurrySpreadingInput> = {}) => evaluateSlurrySpreadingGate({ ...base, ...change })

describe('slurry spreading gate (DueV)', () => {
  it('permits a pass only when every fact is there and every rule is kept', () => {
    for (const base of [spring, rape, grass]) {
      const verdict = gate(base)
      expect(verdict.blocks).toEqual([])
      expect(verdict).toMatchObject({ permitted: true, inBlockingPeriod: false, missingFacts: [] })
    }
  })

  it('holds back when any deciding fact is missing or unreadable', () => {
    const always = ['dateIso', 'landCover', 'applicationMethod', 'nRateKgHa', 'soilFrozen', 'snowCovered', 'waterlogged', 'slopePercent', 'distanceToWaterwayM', 'nitratePollutedArea'] as const
    const cases = [
      ...always.flatMap(key => [[spring, key], [rape, key], [grass, key]] as const),
      [spring, 'crop'], [spring, 'lastMainCropHarvestDateIso'],
      [rape, 'crop'], [rape, 'lastMainCropHarvestDateIso'], [rape, 'sowingDateIso'], [rape, 'ammoniumNRateKgHa'], [rape, 'autumnNitrogenNeedDocumented'],
    ] as const
    for (const [base, key] of cases) {
      const verdict = gate(base, { [key]: undefined })
      expect([key, verdict.permitted, verdict.missingFacts.includes(key)]).toEqual([key, false, true])
    }
    expect(gate(spring, { slopePercent: Number.NaN }).missingFacts).toEqual(['slopePercent'])
    expect(gate(spring, { dateIso: 'soon' }).permitted).toBe(false)
  })

  it('closes arable land from harvest to 31 January unless a crop with an autumn need follows', () => {
    // The case that used to pass: bare arable in September with nothing sown.
    const september = gate(rape, { dateIso: '2026-09-10T08:00:00Z', crop: 'spring_sown_crop' })
    expect(september).toMatchObject({ permitted: false, inBlockingPeriod: true })
    expect(gate(rape, { crop: 'other_winter_crop' }).inBlockingPeriod).toBe(true)
    // Maize still standing in August is not closed: its field was last harvested the year before.
    expect(gate(spring, { dateIso: '2026-08-05', landCover: 'growing_arable', applicationMethod: 'trailing_hose' }).permitted).toBe(true)
    // A bare field in September with last year's harvest date is out of date, not open.
    expect(gate(spring, { dateIso: '2026-09-05' })).toMatchObject({ permitted: false, inBlockingPeriod: null, missingFacts: ['lastMainCropHarvestDateIso'] })
    expect(gate(spring, { dateIso: '2026-01-31' }).inBlockingPeriod).toBe(true)
    expect(gate(spring, { dateIso: '2026-02-01' }).permitted).toBe(true)
  })

  it('keeps the limits of the autumn exception', () => {
    expect(gate(rape, { sowingDateIso: '2026-09-15' }).permitted).toBe(true)
    expect(gate(rape, { sowingDateIso: '2026-09-16' }).inBlockingPeriod).toBe(true)
    expect(gate(rape, { crop: 'winter_barley_after_cereal', sowingDateIso: '2026-09-28' }).permitted).toBe(true)
    expect(gate(rape, { dateIso: '2026-10-01T20:00:00Z' }).permitted).toBe(true)
    // 22:30 UTC is already 2 October in Germany.
    expect(gate(rape, { dateIso: '2026-10-01T22:30:00Z' }).inBlockingPeriod).toBe(true)
    expect(gate(rape, { nRateKgHa: 60, ammoniumNRateKgHa: 30 }).permitted).toBe(true)
    expect(gate(rape, { nRateKgHa: 60.4 }).permitted).toBe(false)
    expect(gate(rape, { ammoniumNRateKgHa: 30.1 }).permitted).toBe(false)
    expect(gate(rape, { autumnNitrogenNeedDocumented: false }).permitted).toBe(false)
    const cabbage = { crop: 'vegetables_or_berries', nRateKgHa: 70 } as const
    expect(gate(rape, { ...cabbage, dateIso: '2026-11-20' }).permitted).toBe(true)
    expect(gate(rape, { ...cabbage, dateIso: '2026-12-01' }).permitted).toBe(false)
  })

  it('caps and closes grassland', () => {
    // The other case that used to pass: 150 kg N on grassland in October.
    expect(gate(grass, { dateIso: '2026-10-10', nRateKgHa: 150 }).permitted).toBe(false)
    expect(gate(grass, { dateIso: '2026-10-10', nRateKgHa: 80 }).permitted).toBe(true)
    expect(gate(grass, { dateIso: '2026-08-31', nRateKgHa: 81 }).permitted).toBe(true)
    expect(gate(grass, { dateIso: '2026-11-01', nRateKgHa: 20 }).inBlockingPeriod).toBe(true)
  })

  it('applies the red-area rules', () => {
    const red = { nitratePollutedArea: true }
    expect(gate(grass, { ...red, dateIso: '2026-09-20', nRateKgHa: 60 }).permitted).toBe(true)
    expect(gate(grass, { ...red, dateIso: '2026-09-20', nRateKgHa: 61 }).permitted).toBe(false)
    expect(gate(grass, { ...red, dateIso: '2026-10-01' }).inBlockingPeriod).toBe(true)
    expect(gate(grass, { nitratePollutedArea: undefined, dateIso: '2026-10-05', nRateKgHa: 40 })).toMatchObject({ permitted: false, inBlockingPeriod: null })

    expect(gate(rape, red)).toMatchObject({ permitted: false, missingFacts: ['availableSoilNitrogenKgHa'] })
    expect(gate(rape, { ...red, availableSoilNitrogenKgHa: 45 }).permitted).toBe(true)
    expect(gate(rape, { ...red, availableSoilNitrogenKgHa: 45.2 }).inBlockingPeriod).toBe(true)
    expect(gate(rape, { ...red, crop: 'winter_barley_after_cereal' }).inBlockingPeriod).toBe(true)
    expect(gate(rape, { ...red, crop: 'catch_crop' }).missingFacts).toEqual(['catchCropUsedAsFeed'])
    expect(gate(rape, { ...red, crop: 'catch_crop', catchCropUsedAsFeed: false }).permitted).toBe(false)
    expect(gate(rape, { ...red, crop: 'catch_crop', catchCropUsedAsFeed: true }).permitted).toBe(true)

    expect(gate(spring, red).missingFacts).toEqual(['precedingCatchCropConditionMet'])
    expect(gate(spring, { ...red, precedingCatchCropConditionMet: false }).permitted).toBe(false)
    expect(gate(spring, { ...red, precedingCatchCropConditionMet: true }).permitted).toBe(true)
  })

  it('keeps the distances to water by slope', () => {
    const needed = (slopePercent: number, extra: Partial<SlurrySpreadingInput> = {}) => gate(spring, { slopePercent, ...extra }).requiredWaterwayDistanceM
    expect([needed(4.9), needed(5), needed(10), needed(15)]).toEqual([4, 4, 5, 10])
    const precise = { preciseEdgeEquipment: true }
    expect([needed(4.9, precise), needed(5, precise), needed(10, precise), needed(15, precise)]).toEqual([1, 3, 5, 10])
    expect(gate(spring, { distanceToWaterwayM: 3.99 }).permitted).toBe(false)
    expect(gate(spring, { distanceToWaterwayM: 1, ...precise }).permitted).toBe(true)
    expect(gate(spring, { slopePercent: 12, distanceToWaterwayM: 4.9 }).permitted).toBe(false)
  })

  it('asks for incorporation or cover on slopes, and splits large doses', () => {
    const hose = { applicationMethod: 'trailing_hose', plannedIncorporationMinutes: 45 } as const
    expect(gate(spring, hose).permitted).toBe(true)
    expect(gate(spring, { ...hose, plannedIncorporationMinutes: 61 }).permitted).toBe(false)
    expect(gate(spring, { ...hose, plannedIncorporationMinutes: undefined }).missingFacts).toEqual(['plannedIncorporationMinutes'])
    expect(gate(spring, { ...hose, slopePercent: 6, distanceToWaterwayM: 15 }).permitted).toBe(false)
    expect(gate(spring, { ...hose, slopePercent: 6, distanceToWaterwayM: 21 }).permitted).toBe(true)
    // From 15 % the whole field counts, however far the water is.
    expect(gate(spring, { ...hose, slopePercent: 16, distanceToWaterwayM: 200 }).permitted).toBe(false)

    const wheat = { landCover: 'growing_arable', applicationMethod: 'trailing_hose', crop: 'other_winter_crop', slopePercent: 7, distanceToWaterwayM: 10 } as const
    expect(gate(spring, wheat).missingFacts).toEqual(['sufficientGroundCover'])
    expect(gate(spring, { ...wheat, sufficientGroundCover: false }).permitted).toBe(false)
    expect(gate(spring, { ...wheat, sufficientGroundCover: true }).permitted).toBe(true)
    expect(gate(spring, { slopePercent: 10, nRateKgHa: 81 }).permitted).toBe(false)
  })

  it('needs strips or injection on sown land, and says when ammonia loss was not assessed', () => {
    expect(gate(grass, { applicationMethod: 'broadcast_splash_plate' }).permitted).toBe(false)
    expect(gate(spring).ammoniaLossRisk).toBe('not_assessed')
    expect(gate(spring, { airTempC: 9, windSpeedMs: 2 }).ammoniaLossRisk).toBe('low')
  })

  it('refuses a request without the facts every pass needs, and names the ones a date adds', async () => {
    const thin = await callAction(SlurrySpreadingAction, { dateIso: '2026-04-15T08:00:00Z', landCover: 'bare_arable', applicationMethod: 'direct_injection' })
    expect(thin.status).toBe(422)
    expect(thin.body.missingFields).toEqual(['nRateKgHa', 'soilFrozen', 'snowCovered', 'waterlogged', 'slopePercent', 'distanceToWaterwayM', 'nitratePollutedArea'])

    const { crop, ...noCrop } = spring
    const held = await callAction(SlurrySpreadingAction, noCrop)
    expect(held).toMatchObject({ status: 200, body: { data: { permitted: false, missingFacts: ['crop'] } } })
    expect((await callAction(SlurrySpreadingAction, { ...noCrop, crop })).body.data.permitted).toBe(true)
  })
})
