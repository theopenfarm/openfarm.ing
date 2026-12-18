/**
 * Subsurface Tile-Drainage Nitrate-Leaching (EU 50 mg NO3/L) & Controlled-Weir Guard.
 */

export interface DrainageNitrateInput {
  fieldName: string
  drainageNitrateMgPerL: number
  autumnResidualNminKgHa: number
  soilMoistureDeficitMm: number
  catchCropEstablished: boolean
  controlledWeirInstalled?: boolean
}

export interface DrainageNitrateVerdict {
  fieldName: string
  euNitrateDirectiveCompliant: boolean
  leachingRisk: 'low' | 'elevated' | 'critical_red_zone'
  weirRecommendation: 'keep_open_drain' | 'raise_weir_retain_water' | 'no_weir_installed'
  advisories: string[]
}

export function evaluateDrainageNitrate(input: DrainageNitrateInput): DrainageNitrateVerdict {
  const no3 = Math.max(0, Number(input.drainageNitrateMgPerL))
  const nmin = Math.max(0, Number(input.autumnResidualNminKgHa))
  const euNitrateDirectiveCompliant = no3 <= 50

  let leachingRisk: DrainageNitrateVerdict['leachingRisk'] = 'low'
  if (no3 > 50 || (nmin > 65 && !input.catchCropEstablished))
    leachingRisk = 'critical_red_zone'
  else if (no3 > 37.5 || nmin > 45)
    leachingRisk = 'elevated'

  let weirRecommendation: DrainageNitrateVerdict['weirRecommendation'] = 'no_weir_installed'
  if (input.controlledWeirInstalled) {
    weirRecommendation = input.soilMoistureDeficitMm >= 25 || no3 > 40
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
    fieldName: input.fieldName.trim().slice(0, 120),
    euNitrateDirectiveCompliant,
    leachingRisk,
    weirRecommendation,
    advisories,
  }
}
