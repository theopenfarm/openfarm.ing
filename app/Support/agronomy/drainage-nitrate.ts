/**
 * Subsurface Tile-Drainage Nitrate-Leaching (EU 50 mg NO3/L) & Controlled-Weir Guard.
 */

export interface DrainageNitrateInput {
  fieldName: string
  drainageNitrateMgPerL: number
  autumnResidualNminKgHa: number
  soilMoistureDeficitMm: number
  catchCropEstablished: boolean
  controlledWeirInstalled: boolean
}

export interface DrainageNitrateVerdict {
  fieldName: string
  /** Null when a fact the assessment needs is missing. */
  euNitrateDirectiveCompliant: boolean | null
  leachingRisk: 'not_assessed' | 'low' | 'elevated' | 'critical_red_zone'
  weirRecommendation: 'not_assessed' | 'keep_open_drain' | 'raise_weir_retain_water' | 'no_weir_installed'
  advisories: string[]
}

export function evaluateDrainageNitrate(input: DrainageNitrateInput): DrainageNitrateVerdict {
  const rawNo3 = Number(input.drainageNitrateMgPerL)
  const rawNmin = Number(input.autumnResidualNminKgHa)
  const rawDeficit = Number(input.soilMoistureDeficitMm)
  const safeFieldName = typeof input.fieldName === 'string' && input.fieldName.trim()
    ? input.fieldName.trim().slice(0, 120)
    : 'Drained Parcel'

  if (
    !Number.isFinite(rawNo3) || rawNo3 < 0
    || !Number.isFinite(rawNmin) || rawNmin < 0
    || !Number.isFinite(rawDeficit)
    || typeof input.catchCropEstablished !== 'boolean'
    || typeof input.controlledWeirInstalled !== 'boolean'
  ) {
    return {
      fieldName: safeFieldName,
      euNitrateDirectiveCompliant: null,
      leachingRisk: 'not_assessed',
      weirRecommendation: 'not_assessed',
      advisories: ['Not assessed: the nitrate, Nmin or soil-moisture reading, or whether a catch crop and a weir are in place, is missing or cannot be read.'],
    }
  }

  const no3 = rawNo3
  const nmin = rawNmin
  const euNitrateDirectiveCompliant = no3 <= 50

  let leachingRisk: DrainageNitrateVerdict['leachingRisk'] = 'low'
  if (no3 > 50 || (nmin > 65 && !input.catchCropEstablished))
    leachingRisk = 'critical_red_zone'
  else if (no3 > 37.5 || nmin > 45)
    leachingRisk = 'elevated'

  let weirRecommendation: DrainageNitrateVerdict['weirRecommendation'] = 'no_weir_installed'
  if (input.controlledWeirInstalled) {
    weirRecommendation = rawDeficit >= 25 || no3 > 40
      ? 'raise_weir_retain_water'
      : 'keep_open_drain'
  }

  const advisories: string[] = []
  if (!euNitrateDirectiveCompliant)
    advisories.push(`Tile-drainage nitrate ${no3} mg/L exceeds EU Nitrate Directive 50 mg/L ceiling (Rotes Gebiet risk).`)
  if (nmin > 45 && !input.catchCropEstablished)
    advisories.push(`High autumn residual Nmin (${nmin} kg/ha) without catch crop: sow winter-hardy Zwischenfrucht to immobilize nitrate.`)
  if (weirRecommendation === 'raise_weir_retain_water')
    advisories.push('Raise controlled drainage weir boards to retain root-zone moisture and reduce subsurface nitrate export.')
  if (advisories.length === 0)
    advisories.push(`Drainage nitrate (${no3} mg/L) and residual Nmin (${nmin} kg/ha) are within safe bounds.`)

  return {
    fieldName: safeFieldName,
    euNitrateDirectiveCompliant,
    leachingRisk,
    weirRecommendation,
    advisories,
  }
}
