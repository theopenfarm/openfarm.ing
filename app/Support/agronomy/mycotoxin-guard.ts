/**
 * Grain Mycotoxin (DON / ZEA / Ochratoxin A) & Ergot Sclerotia Guard (EU Reg. 2023/915).
 */

export type GrainCommodity = 'milling_wheat' | 'durum_oats' | 'maize' | 'rye'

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
  eu2023915Compliant: boolean
  donLimitUgPerKg: number
  zeaLimitUgPerKg: number
  ergotLimitGramsPerKg: number
  siloAction: 'accept_food_grade' | 'optical_sort_clean' | 'divert_feed_or_reject'
  findings: string[]
}

const EU_2023_915_DON: Record<GrainCommodity, number> = {
  milling_wheat: 1000,
  durum_oats: 1750,
  maize: 1250,
  rye: 1000,
}

const EU_2023_915_ZEA: Record<GrainCommodity, number> = {
  milling_wheat: 100,
  durum_oats: 100,
  maize: 350,
  rye: 100,
}

const EU_2023_915_ERGOT: Record<GrainCommodity, number> = {
  milling_wheat: 0.2,
  durum_oats: 0.2,
  maize: 0.2,
  rye: 0.2,
}

export function evaluateMycotoxinGuard(input: MycotoxinGuardInput): MycotoxinGuardEvaluation {
  const findings: string[] = []
  let riskPts = 0
  if (input.precedingCropIsMaize) riskPts += 2
  if (input.noTillResidueOnSurface) riskPts += 2
  if (input.floweringRainfallMm >= 30) riskPts += 2
  else if (input.floweringRainfallMm >= 15) riskPts += 1

  const fusariumPreHarvestRisk: MycotoxinGuardEvaluation['fusariumPreHarvestRisk'] = riskPts >= 4 ? 'high' : riskPts >= 2 ? 'moderate' : 'low'
  if (fusariumPreHarvestRisk === 'high') {
    findings.push('High Fusarium head blight risk (maize residue + wet flowering): sample combine hopper before co-mingling in main silo.')
  }

  const donLimit = EU_2023_915_DON[input.commodity]
  const zeaLimit = EU_2023_915_ZEA[input.commodity]
  const ergotLimit = EU_2023_915_ERGOT[input.commodity]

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

  const eu2023915Compliant = !donExceeded && !zeaExceeded && !otaExceeded && !ergotExceeded
  let siloAction: MycotoxinGuardEvaluation['siloAction'] = 'accept_food_grade'
  if (donExceeded || zeaExceeded || otaExceeded) {
    siloAction = 'divert_feed_or_reject'
  }
  else if (ergotExceeded) {
    siloAction = 'optical_sort_clean'
  }

  return {
    fusariumPreHarvestRisk,
    eu2023915Compliant,
    donLimitUgPerKg: donLimit,
    zeaLimitUgPerKg: zeaLimit,
    ergotLimitGramsPerKg: ergotLimit,
    siloAction,
    findings,
  }
}
