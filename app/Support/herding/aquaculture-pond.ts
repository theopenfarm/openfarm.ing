/**
 * Aquaculture & Farm-Pond (Teichwirtschaft) Dissolved Oxygen (DO) & Toxic NH3 Guard.
 *
 * Computes unionized toxic ammonia (NH3) fraction from Total Ammonia Nitrogen (TAN),
 * pH, and water temperature, and triggers emergency paddlewheel aeration when DO
 * drops below species survival floors (carp < 5.0 mg/L, trout < 6.5 mg/L).
 */

import { roundUp } from '../limits'

export const POND_SPECIES = ['carp', 'trout', 'zander'] as const

export interface AquaculturePondInput {
  pondName: string
  species: typeof POND_SPECIES[number]
  waterTempC: number
  dissolvedOxygenMgL: number
  waterPh: number
  totalAmmoniaTanMgL: number
}

export interface AquaculturePondVerdict {
  pondName: string
  minSafeDoMgL: number
  unionizedNh3MgL: number
  status: 'healthy' | 'advisory' | 'emergency_aerate_now'
  emergencyAeratorRequired: boolean
  alerts: string[]
}

export function evaluateAquaculturePond(input: AquaculturePondInput): AquaculturePondVerdict {
  const validSpecies = POND_SPECIES.includes(input.species)
  const tempC = Number(input.waterTempC)
  const ph = Number(input.waterPh)
  const rawTan = Number(input.totalAmmoniaTanMgL)
  const rawDo = Number(input.dissolvedOxygenMgL)
  const minSafeDoMgL = input.species === 'trout' ? 6.5 : input.species === 'zander' ? 5.5 : 5.0

  const pondName = String(input.pondName ?? 'Pond').trim().slice(0, 120)

  if (
    !validSpecies
    || !Number.isFinite(tempC) || tempC < -2 || tempC > 45
    || !Number.isFinite(ph) || ph < 0 || ph > 14
    || !Number.isFinite(rawTan) || rawTan < 0
    || !Number.isFinite(rawDo) || rawDo < 0
  ) {
    return {
      pondName,
      minSafeDoMgL,
      unionizedNh3MgL: 1,
      status: 'emergency_aerate_now',
      emergencyAeratorRequired: true,
      alerts: ['Fail-closed pond sensor alarm: invalid or out-of-range DO, pH, TAN, or water temperature reading ([-2, 45] C); engage backup aeration.'],
    }
  }

  const tan = Math.max(0, rawTan)
  const doMgL = Math.max(0, rawDo)

  // Emerson (1975) unionized NH3-N fraction converted to mg/L NH3 via molar mass ratio 17.031 / 14.007.
  const pKa = 0.09018 + 2729.92 / (tempC + 273.15)
  const nh3Fraction = 1 / (1 + 10 ** (pKa - ph))
  const NH3_TO_N_MOLAR_RATIO = 17.031 / 14.007
  const rawNh3MgL = tan * nh3Fraction * NH3_TO_N_MOLAR_RATIO
  const unionizedNh3MgL = roundUp(rawNh3MgL, 4)

  const alerts: string[] = []
  let emergencyAeratorRequired = false
  let status: AquaculturePondVerdict['status'] = 'healthy'

  if (doMgL < minSafeDoMgL) {
    status = 'emergency_aerate_now'
    emergencyAeratorRequired = true
    alerts.push(`Hypoxia alert: DO ${doMgL} mg/L is below ${minSafeDoMgL} mg/L floor for ${input.species}; engage paddlewheel/oxygen diffusers immediately.`)
  }
  else if (doMgL < minSafeDoMgL + 1.0) {
    status = 'advisory'
    alerts.push(`Marginal dissolved oxygen (${doMgL} mg/L): pause evening feeding and prepare night aeration.`)
  }

  const nh3EmergencyLimit = input.species === 'trout' ? 0.02 : 0.05
  const nh3AdvisoryLimit = input.species === 'trout' ? 0.01 : 0.02

  if (rawNh3MgL >= nh3EmergencyLimit) {
    status = 'emergency_aerate_now'
    emergencyAeratorRequired = true
    alerts.push(`Toxic unionized NH3 (${unionizedNh3MgL} mg/L >= ${nh3EmergencyLimit} mg/L ceiling for ${input.species} at pH ${ph}, ${tempC} C): flush pond with fresh inflow and halt feeding.`)
  }
  else if (rawNh3MgL >= nh3AdvisoryLimit) {
    if (status === 'healthy')
      status = 'advisory'
    alerts.push(`Elevated unionized NH3 (${unionizedNh3MgL} mg/L): monitor pH swings closely.`)
  }

  if (input.species === 'trout' && tempC > 20) {
    status = 'emergency_aerate_now'
    emergencyAeratorRequired = true
    alerts.push(`Trout thermal stress (${tempC} C > 20 C): increase cold spring inflow.`)
  }

  if (alerts.length === 0)
    alerts.push(`Pond parameters optimal (DO ${doMgL} mg/L, NH3 ${unionizedNh3MgL} mg/L).`)

  return {
    pondName,
    minSafeDoMgL,
    unionizedNh3MgL,
    status,
    emergencyAeratorRequired,
    alerts,
  }
}
