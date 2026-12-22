import { describe, expect, it } from 'bun:test'
import { evaluateCropRotation } from '../../app/Support/agronomy/crop-rotation'
import { calculateGrainDrying } from '../../app/Support/agronomy/grain-drying'
import { evaluateSilageAndBiogas } from '../../app/Support/agronomy/silage-biogas'
import { calcCerealEmcWetBasisPct } from '../../app/Support/agronomy/silo-co2-aeration'

describe('crop rotation', () => {
  const rotation = (previousCropsOldestFirst: Parameters<typeof evaluateCropRotation>[0]['previousCropsOldestFirst'], proposedNextCrop: Parameters<typeof evaluateCropRotation>[0]['proposedNextCrop'], catchCropGrownBetween?: boolean) =>
    evaluateCropRotation({ fieldName: 'West', previousCropsOldestFirst, proposedNextCrop, catchCropGrownBetween })

  it('does not call a field without history compliant or healthy', () => {
    for (const history of [[], ['maize']] as const) {
      const verdict = rotation([...history], 'oilseed_rape')
      expect(verdict.gaec7Compliant).toBeNull()
      expect(verdict.phytosanitaryStatus).toBe('not_assessed')
      expect(verdict.recommendedAlternatives).toEqual([])
    }
    // Two years decide GLOEZ 7, but not a four-year break.
    expect(rotation(['oats', 'maize'], 'potato')).toMatchObject({ gaec7Compliant: true, phytosanitaryStatus: 'not_assessed' })
    // A break already broken is known however short the history is.
    expect(rotation(['potato'], 'potato').phytosanitaryStatus).toBe('violation_break_interval')
  })

  it('judges GLOEZ 7 as far as one field can', () => {
    expect(rotation(['oats', 'potato', 'maize'], 'winter_barley')).toMatchObject({ gaec7Compliant: true, phytosanitaryStatus: 'healthy' })
    expect(rotation(['maize', 'maize'], 'maize', true).gaec7Compliant).toBe(false)
    expect(rotation(['oats', 'maize'], 'maize', true).gaec7Compliant).toBe(true)
    // Without a catch crop it depends on the rest of the holding's arable land.
    const repeat = rotation(['oats', 'maize'], 'maize')
    expect(repeat.gaec7Compliant).toBeNull()
    expect(repeat.phytosanitaryStatus).toBe('caution')
    expect(repeat.warnings.join(' ')).toContain('33 %')
  })
})

describe('grain drying', () => {
  const wheat = { crop: 'wheat', wetTonnes: 100, initialMoisturePct: 18 } as const

  it('does not invent the weather or the energy price', () => {
    const verdict = calculateGrainDrying(wheat)
    expect(verdict.dryTonnes).toBe(95.35)
    expect(verdict.targetMoisturePct).toBe(14)
    expect(verdict).toMatchObject({ estimatedDryingCostEur: null, ambientEquilibriumMoisturePct: null, ambientAerationSafe: null })
    expect(calculateGrainDrying({ ...wheat, energyPriceEurPerKwh: 0.1 }).estimatedDryingCostEur).toBeGreaterThan(600)
    expect(calculateGrainDrying({ ...wheat, crop: 'rice' as 'wheat' })).toMatchObject({ dryTonnes: null, estimatedThermalKwh: null })
  })

  it('reads wheat moisture from the same model as the silo aeration check', () => {
    for (const [ambientTempC, ambientRhPct] of [[5, 70], [20, 60], [30, 45]] as const) {
      const verdict = calculateGrainDrying({ ...wheat, ambientTempC, ambientRhPct })
      expect(verdict.ambientEquilibriumMoisturePct).toBeCloseTo(calcCerealEmcWetBasisPct(ambientTempC, ambientRhPct), 1)
      expect(verdict.ambientAerationSafe).toBe(true)
    }
    expect(calculateGrainDrying({ ...wheat, ambientTempC: 12, ambientRhPct: 80 }).ambientAerationSafe).toBe(false)
  })
})

describe('silage clamp', () => {
  it('compares the raw density and advance with the targets', () => {
    // 219.6 kg/m3 used to round up to the 220 target; 2.496 m/week to 2.5.
    const verdict = evaluateSilageAndBiogas({
      substrate: 'maize_silage', clampWidthM: 10, clampHeightM: 1, clampLengthM: 100, freshMassTonnes: 627.43, dryMatterPct: 35, dailyFeedOutTonnes: 2.2373, season: 'summer',
    })
    expect(verdict).toMatchObject({ compactionStatus: 'undercompacted_heating_risk', aerobicSpoilageRisk: 'high_increase_feedout' })
  })
})
