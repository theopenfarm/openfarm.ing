import { isAbove, roundUp } from '../limits'
import { pow } from './detmath'

/**
 * Livestock Thermal Welfare Engine: Temperature-Humidity Index (THI) Heat-Stress
 * & Wind-Chill Cold-Stress Gate for Automated Herding and Grazing.
 *
 * Uses the NRC / NOAA cattle & small-ruminant THI equation:
 *   THI = 0.8 * T + (RH / 100) * (T - 14.4) + 46.4
 * Defers non-emergency herding above the limit the drive gate holds the mob to
 * (`HERDING_MAX_THI`) and escalates shade/water-trough checks.
 */

/** The highest THI at which a mob of this temperament may be driven. The drive gate and this check share it. */
export const HERDING_MAX_THI = { calm: 76, standard: 74, shy: 72 } as const
/** Dairy cows in milk are never driven above this, whatever their temperament. */
export const HERDING_MAX_THI_DAIRY = 72
export const HERD_TEMPERAMENTS = ['calm', 'standard', 'shy'] as const

export const LIVESTOCK_SPECIES = ['dairy_cattle', 'beef_cattle', 'sheep', 'lambs', 'goats'] as const
export type LivestockSpecies = typeof LIVESTOCK_SPECIES[number]
export const SOLAR_LOADS = ['shaded', 'partly_cloudy', 'full_sun'] as const
export type ThermalStressBand = 'not_assessed' | 'cold_danger' | 'cold_alert' | 'comfortable' | 'heat_alert' | 'heat_danger' | 'heat_emergency'

export interface LivestockThermalInput {
  species: LivestockSpecies
  ambientTempC: number
  relativeHumidityPct: number
  windSpeedMs: number
  solarLoad: typeof SOLAR_LOADS[number]
  /** Scales the extra water to the herd; without it only the amount per head is given. */
  headCount?: number
  emergencyMove?: boolean
  /** How the mob takes pressure. Left out, the strictest limit applies, the one of a shy mob. */
  temperament?: typeof HERD_TEMPERAMENTS[number]
}

export interface LivestockThermalAssessment {
  species: LivestockSpecies
  /** Null when a reading is missing or cannot be read. */
  thi: number | null
  windChillC: number | null
  band: ThermalStressBand
  herdingPermitted: boolean
  /** Null when the check could not be made. */
  herdingMaxThi: number | null
  recommendedWindow: string
  extraWaterLitersPerHeadDay: number | null
  totalExtraWaterLitersDay: number | null
  warnings: string[]
  guidance: string[]
}

function livestockThi(ambientTempC: number, relativeHumidityPct: number): number {
  return 0.8 * ambientTempC + (relativeHumidityPct / 100) * (ambientTempC - 14.4) + 46.4
}

function windChill(ambientTempC: number, windSpeedMs: number): number {
  const kmh = windSpeedMs * 3.6
  if (ambientTempC > 10 || kmh < 4.8)
    return ambientTempC
  const wind = pow(kmh, 0.16)
  return 13.12 + 0.6215 * ambientTempC - 11.37 * wind + 0.3965 * ambientTempC * wind
}

export function evaluateLivestockThermalWelfare(input: LivestockThermalInput): LivestockThermalAssessment {
  const { species, headCount } = input
  if (
    !LIVESTOCK_SPECIES.includes(species)
    || !SOLAR_LOADS.includes(input.solarLoad)
    || (input.temperament !== undefined && !HERD_TEMPERAMENTS.includes(input.temperament))
    || !Number.isFinite(input.ambientTempC)
    || !Number.isFinite(input.relativeHumidityPct) || input.relativeHumidityPct < 0 || input.relativeHumidityPct > 100
    || !Number.isFinite(input.windSpeedMs) || input.windSpeedMs < 0
    || (headCount !== undefined && (!Number.isSafeInteger(headCount) || headCount <= 0))
  ) {
    return {
      species,
      thi: null,
      windChillC: null,
      band: 'not_assessed',
      herdingPermitted: false,
      herdingMaxThi: null,
      recommendedWindow: 'Hold herd: verify species, sun, ambient temperature, humidity, wind and head count',
      extraWaterLitersPerHeadDay: null,
      totalExtraWaterLitersDay: null,
      warnings: ['A reading the thermal check needs is missing or cannot be read: automated herding blocked fail-closed.'],
      guidance: ['Inspect weather station sensors before resuming automated livestock movement.'],
    }
  }
  const solarOffset = input.solarLoad === 'full_sun' ? 2.5 : input.solarLoad === 'partly_cloudy' ? 1.0 : 0
  const thi = livestockThi(input.ambientTempC, input.relativeHumidityPct) + solarOffset
  const windChillC = windChill(input.ambientTempC, input.windSpeedMs)
  const shownThi = Number(thi.toFixed(1))
  const shownChill = Number(windChillC.toFixed(1))
  const temperamentLimit = HERDING_MAX_THI[input.temperament ?? 'shy']
  const herdingMaxThi = species === 'dairy_cattle' ? Math.min(temperamentLimit, HERDING_MAX_THI_DAIRY) : temperamentLimit

  // Dairy cows experience heat stress earlier (THI >= 68); beef/sheep around 72.
  const alertFloor = species === 'dairy_cattle' ? 68 : 72
  const dangerFloor = species === 'dairy_cattle' ? 78 : 80
  const emergencyFloor = species === 'dairy_cattle' ? 84 : 86
  const coldDangerCeiling = species === 'lambs' ? 2 : -10
  const coldAlertCeiling = species === 'lambs' ? 6 : -3

  let band: ThermalStressBand = 'comfortable'
  let herdingPermitted = true
  let recommendedWindow = 'Any daylight window (standard calm-herding pace)'
  let extraWaterPerHead = 0
  const warnings: string[] = []
  const guidance: string[] = []

  if (thi >= emergencyFloor) {
    band = 'heat_emergency'
    herdingPermitted = Boolean(input.emergencyMove)
    recommendedWindow = 'Hold herd in shade; only move after sunset (21:00-05:30)'
    extraWaterPerHead = species === 'dairy_cattle' ? 45 : species === 'beef_cattle' ? 30 : 4.5
    warnings.push(`Severe livestock heat-stress emergency (THI ${shownThi} >= ${emergencyFloor}).`)
    guidance.push('Verify shade access, active barn ventilation/sprinklers, and trough flow immediately.')
    if (!input.emergencyMove)
      guidance.push('Non-emergency autonomous herding is blocked to prevent hyperthermia.')
  }
  else if (thi >= dangerFloor) {
    band = 'heat_danger'
    herdingPermitted = Boolean(input.emergencyMove)
    recommendedWindow = 'Defer to early dawn (04:30-07:30) or dusk (20:00-22:00)'
    extraWaterPerHead = species === 'dairy_cattle' ? 28 : species === 'beef_cattle' ? 18 : 2.8
    warnings.push(`Heat-stress danger band (THI ${shownThi} >= ${dangerFloor}) for ${species.replace('_', ' ')}.`)
    guidance.push('Defer routine pasture rotations to dawn/dusk and inspect field water troughs.')
  }
  else if (thi >= alertFloor) {
    band = 'heat_alert'
    herdingPermitted = true
    recommendedWindow = 'Prefer morning hours before 11:00; cap walk speed <= 0.7 m/s'
    extraWaterPerHead = species === 'dairy_cattle' ? 14 : species === 'beef_cattle' ? 10 : 1.5
    guidance.push(`Mild heat load (THI ${shownThi}): reduce herding pace and allow shade pauses.`)
    if (isAbove(thi, herdingMaxThi)) {
      herdingPermitted = Boolean(input.emergencyMove)
      recommendedWindow = 'Defer to early dawn (04:30-07:30) or dusk (20:00-22:00)'
      warnings.push(`THI ${roundUp(thi, 1)} is above ${herdingMaxThi}, the limit for driving ${species === 'dairy_cattle' ? 'dairy cows' : `a ${input.temperament ?? 'shy'} mob`}.`)
      if (species !== 'dairy_cattle' && input.temperament === undefined)
        guidance.push('The temperament of the mob was not given, so the limit of a shy one applies.')
    }
  }
  else if (windChillC <= coldDangerCeiling) {
    band = 'cold_danger'
    herdingPermitted = Boolean(input.emergencyMove)
    recommendedWindow = 'Shelter-only; move herd only toward windbreak/barn if needed'
    warnings.push(`Cold-stress / hypothermia danger (wind chill ${shownChill} C) for ${species.replace('_', ' ')}.`)
    guidance.push('Prioritize sheltered paddocks, dry bedding, and heated water troughs.')
  }
  else if (windChillC <= coldAlertCeiling) {
    band = 'cold_alert'
    herdingPermitted = true
    recommendedWindow = 'Keep moves brief and sheltered from prevailing wind'
    guidance.push(`Elevated wind chill (${shownChill} C): monitor young stock closely.`)
  }
  else {
    guidance.push(`Thermal comfort optimal (THI ${shownThi}, wind chill ${shownChill} C).`)
  }

  return {
    species,
    thi: shownThi,
    windChillC: shownChill,
    band,
    herdingPermitted,
    herdingMaxThi,
    recommendedWindow,
    extraWaterLitersPerHeadDay: extraWaterPerHead,
    totalExtraWaterLitersDay: headCount === undefined ? null : Number((extraWaterPerHead * headCount).toFixed(1)),
    warnings,
    guidance,
  }
}
