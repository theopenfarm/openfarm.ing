/**
 * Grain Mycotoxin (DON / ZEA / Ochratoxin A) & Ergot Sclerotia Guard (EU Reg. 2023/915).
 */

export type GrainCommodity = 'milling_wheat' | 'durum_wheat' | 'oats' | 'durum_oats' | 'maize' | 'rye'

export interface MycotoxinGuardInput {
  commodity: GrainCommodity
  precedingCropIsMaize: boolean
  noTillResidueOnSurface: boolean
  floweringRainfallMm: number
  measuredDonUgPerKg?: number
  measuredZeaUgPerKg?: number
  measuredOtaUgPerKg?: number
  ergotSclerotiaGramsPerKg?: number
}

export interface MycotoxinGuardEvaluation {
  fusariumPreHarvestRisk: 'low' | 'moderate' | 'high'
  /** Null until every regulated contaminant has been measured and none is over its limit. */
  eu2023915Compliant: boolean | null
  donLimitUgPerKg: number
  zeaLimitUgPerKg: number
  ergotLimitGramsPerKg: number
  siloAction: 'accept_food_grade' | 'hold_and_sample' | 'optical_sort_clean' | 'divert_feed_or_reject'
  /** Contaminants without a lab value. */
  missingAssays: string[]
  findings: string[]
}

// EU Reg. 2023/915 Annex I 1.6 as amended by EU Reg. 2024/1022 (applies from 1 July 2024), unprocessed
// cereals: 1000 ug/kg for cereals other than durum wheat, oats and maize; 1500 for durum wheat and for
// maize not intended for wet milling (both lowered from 1750); 1750 for oats with husk.
const EU_2023_915_DON: Record<GrainCommodity, number> = {
  milling_wheat: 1000,
  durum_wheat: 1500,
  oats: 1750,
  durum_oats: 1500,
  maize: 1500,
  rye: 1000,
}

const EU_2023_915_ZEA: Record<GrainCommodity, number> = {
  milling_wheat: 100,
  durum_wheat: 100,
  oats: 100,
  durum_oats: 100,
  maize: 350,
  rye: 100,
}

const EU_2023_915_ERGOT: Record<GrainCommodity, number> = {
  milling_wheat: 0.2,
  durum_wheat: 0.2,
  oats: 0.2,
  durum_oats: 0.2,
  maize: 0.2,
  rye: 0.2,
}

export function evaluateMycotoxinGuard(input: MycotoxinGuardInput): MycotoxinGuardEvaluation {
  const findings: string[] = []
  const knownCommodity = Object.prototype.hasOwnProperty.call(EU_2023_915_DON, input.commodity)
  const donLimit = knownCommodity ? EU_2023_915_DON[input.commodity] : 1000
  const zeaLimit = knownCommodity ? EU_2023_915_ZEA[input.commodity] : 100
  const ergotLimit = knownCommodity ? EU_2023_915_ERGOT[input.commodity] : 0.2

  const measuredChecks = [
    ['DON', input.measuredDonUgPerKg],
    ['ZEA', input.measuredZeaUgPerKg],
    ['OTA', input.measuredOtaUgPerKg],
    ['Ergot', input.ergotSclerotiaGramsPerKg],
  ] as const
  const invalidMeasurements = measuredChecks
    .filter(([, v]) => v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < 0))
    .map(([name]) => name)
  const missingAssays = measuredChecks.filter(([, v]) => v === undefined).map(([name]) => name)

  if (!knownCommodity || !Number.isFinite(input.floweringRainfallMm) || input.floweringRainfallMm < 0 || invalidMeasurements.length > 0) {
    return {
      fusariumPreHarvestRisk: 'high',
      eu2023915Compliant: false,
      donLimitUgPerKg: donLimit,
      zeaLimitUgPerKg: zeaLimit,
      ergotLimitGramsPerKg: ergotLimit,
      siloAction: 'divert_feed_or_reject',
      missingAssays,
      findings: ['Fail-closed food-safety rejection: unknown grain commodity or invalid/negative lab measurement.'],
    }
  }

  let riskPts = 0
  if (input.precedingCropIsMaize) riskPts += 2
  if (input.noTillResidueOnSurface) riskPts += 2
  if (input.floweringRainfallMm >= 30) riskPts += 2
  else if (input.floweringRainfallMm >= 15) riskPts += 1

  const fusariumPreHarvestRisk: MycotoxinGuardEvaluation['fusariumPreHarvestRisk'] = riskPts >= 4 ? 'high' : riskPts >= 2 ? 'moderate' : 'low'
  if (fusariumPreHarvestRisk === 'high') {
    findings.push('High Fusarium head blight risk (maize residue + wet flowering): sample combine hopper before co-mingling in main silo.')
  }

  let donExceeded = false
  let zeaExceeded = false
  let otaExceeded = false
  let ergotExceeded = false

  if (input.measuredDonUgPerKg !== undefined && input.measuredDonUgPerKg > donLimit) {
    donExceeded = true
    findings.push(`DON (${input.measuredDonUgPerKg} ug/kg) exceeds EU Reg. 2023/915 limit (${donLimit} ug/kg) for ${input.commodity}.`)
  }
  if (input.measuredZeaUgPerKg !== undefined && input.measuredZeaUgPerKg > zeaLimit) {
    zeaExceeded = true
    findings.push(`Zearalenone (${input.measuredZeaUgPerKg} ug/kg) exceeds EU Reg. 2023/915 limit (${zeaLimit} ug/kg).`)
  }
  if (input.measuredOtaUgPerKg !== undefined && input.measuredOtaUgPerKg > 5.0) {
    otaExceeded = true
    findings.push(`Ochratoxin A (${input.measuredOtaUgPerKg} ug/kg) exceeds 5.0 ug/kg unprocessed cereal ceiling.`)
  }
  if (input.ergotSclerotiaGramsPerKg !== undefined && input.ergotSclerotiaGramsPerKg > ergotLimit) {
    ergotExceeded = true
    findings.push(`Ergot sclerotia (${input.ergotSclerotiaGramsPerKg} g/kg) exceeds EU 2023/915 cap (${ergotLimit} g/kg): route through optical color sorter.`)
  }

  const exceeded = donExceeded || zeaExceeded || otaExceeded || ergotExceeded
  const eu2023915Compliant = exceeded ? false : missingAssays.length > 0 ? null : true
  let siloAction: MycotoxinGuardEvaluation['siloAction'] = 'accept_food_grade'
  if (donExceeded || zeaExceeded || otaExceeded) {
    siloAction = 'divert_feed_or_reject'
  }
  else if (ergotExceeded) {
    siloAction = 'optical_sort_clean'
  }
  else if (missingAssays.length > 0) {
    siloAction = 'hold_and_sample'
  }
  if (missingAssays.length > 0) {
    findings.push(`No lab value for ${missingAssays.join(', ')}: compliance is unknown. Hold the lot apart and sample it before release.`)
  }

  return {
    fusariumPreHarvestRisk,
    eu2023915Compliant,
    donLimitUgPerKg: donLimit,
    zeaLimitUgPerKg: zeaLimit,
    ergotLimitGramsPerKg: ergotLimit,
    siloAction,
    missingAssays,
    findings,
  }
}
