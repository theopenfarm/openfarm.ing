/**
 * Livestock Thermal Welfare Engine: Temperature-Humidity Index (THI) Heat-Stress
 * & Wind-Chill Cold-Stress Gate for Automated Herding and Grazing.
 *
 * Uses the NRC / NOAA cattle & small-ruminant THI equation:
 *   THI = 0.8 * T + (RH / 100) * (T - 14.4) + 46.4
 * Automatically defers non-emergency midday herding at THI >= 78 (Danger)
 * and escalates shade/water-trough checks.
 */

export type LivestockSpecies = 'dairy_cattle' | 'beef_cattle' | 'sheep' | 'lambs' | 'goats'
export type ThermalStressBand = 'cold_danger' | 'cold_alert' | 'comfortable' | 'heat_alert' | 'heat_danger' | 'heat_emergency'

export interface LivestockThermalInput {
  species?: LivestockSpecies
  ambientTempC: number
  relativeHumidityPct: number
  windSpeedMs?: number
  solarLoad?: 'shaded' | 'partly_cloudy' | 'full_sun'
  headCount?: number
  emergencyMove?: boolean
}

export interface LivestockThermalAssessment {
  species: LivestockSpecies
  thi: number
  windChillC: number
  band: ThermalStressBand
  herdingPermitted: boolean
  recommendedWindow: string
  extraWaterLitersPerHeadDay: number
  totalExtraWaterLitersDay: number
  warnings: string[]
  guidance: string[]
}

export function computeLivestockThi(ambientTempC: number, relativeHumidityPct: number): number {
  const rh = Math.max(0, Math.min(100, relativeHumidityPct))
  return Number((0.8 * ambientTempC + (rh / 100) * (ambientTempC - 14.4) + 46.4).toFixed(1))
}

export function computeWindChillC(ambientTempC: number, windSpeedMs: number): number {
  const kmh = Math.max(0, windSpeedMs) * 3.6
  if (ambientTempC > 10 || kmh < 4.8)
    return Number(ambientTempC.toFixed(1))
  const wc = 13.12 + 0.6215 * ambientTempC - 11.37 * (kmh ** 0.16) + 0.3965 * ambientTempC * (kmh ** 0.16)
  return Number(wc.toFixed(1))
}

const VALID_SPECIES = new Set<LivestockSpecies>(['dairy_cattle', 'beef_cattle', 'sheep', 'lambs', 'goats'])
const VALID_SOLAR = new Set(['shaded', 'partly_cloudy', 'full_sun'])

export function evaluateLivestockThermalWelfare(input: LivestockThermalInput): LivestockThermalAssessment {
  const rawSpecies = input.species ?? 'dairy_cattle'
  const validSpecies = VALID_SPECIES.has(rawSpecies)
  const species: LivestockSpecies = validSpecies ? rawSpecies : 'dairy_cattle'
  const rawWind = input.windSpeedMs ?? 2.5
  const rawHead = input.headCount ?? 40
  const validSolar = input.solarLoad === undefined || VALID_SOLAR.has(input.solarLoad)
  if (
    !validSpecies
    || !validSolar
    || !Number.isFinite(input.ambientTempC)
    || !Number.isFinite(input.relativeHumidityPct) || input.relativeHumidityPct < 0 || input.relativeHumidityPct > 100
    || !Number.isFinite(rawWind) || rawWind < 0
    || !Number.isFinite(rawHead) || rawHead <= 0
  ) {
    return {
      species,
      thi: 100,
      windChillC: -40,
      band: 'heat_emergency',
      herdingPermitted: false,
      recommendedWindow: 'Hold herd: verify species, ambient temperature, humidity, and wind sensors',
      extraWaterLitersPerHeadDay: 0,
      totalExtraWaterLitersDay: 0,
      warnings: ['Invalid species or non-finite thermal welfare sensor telemetry: automated herding blocked fail-closed.'],
      guidance: ['Inspect weather station sensors before resuming automated livestock movement.'],
    }
  }
  const windMs = Math.max(0, Number(rawWind))
  const headCount = Math.max(1, Math.min(10_000, Math.floor(Number(input.headCount ?? 40))))
  const solarOffset = input.solarLoad === 'full_sun' ? 2.5 : input.solarLoad === 'partly_cloudy' ? 1.0 : 0

  const baseThi = computeLivestockThi(input.ambientTempC, input.relativeHumidityPct)
  const thi = Number((baseThi + solarOffset).toFixed(1))
  const windChillC = computeWindChillC(input.ambientTempC, windMs)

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
    warnings.push(`Severe livestock heat-stress emergency (THI ${thi} >= ${emergencyFloor}).`)
    guidance.push('Verify shade access, active barn ventilation/sprinklers, and trough flow immediately.')
    if (!input.emergencyMove)
      guidance.push('Non-emergency autonomous herding is blocked to prevent hyperthermia.')
  }
  else if (thi >= dangerFloor) {
    band = 'heat_danger'
    herdingPermitted = Boolean(input.emergencyMove)
    recommendedWindow = 'Defer to early dawn (04:30-07:30) or dusk (20:00-22:00)'
    extraWaterPerHead = species === 'dairy_cattle' ? 28 : species === 'beef_cattle' ? 18 : 2.8
    warnings.push(`Heat-stress danger band (THI ${thi} >= ${dangerFloor}) for ${species.replace('_', ' ')}.`)
    guidance.push('Defer routine pasture rotations to dawn/dusk and inspect field water troughs.')
  }
  else if (thi >= alertFloor) {
    band = 'heat_alert'
    herdingPermitted = true
    recommendedWindow = 'Prefer morning hours before 11:00; cap walk speed <= 0.7 m/s'
    extraWaterPerHead = species === 'dairy_cattle' ? 14 : species === 'beef_cattle' ? 10 : 1.5
    guidance.push(`Mild heat load (THI ${thi}): reduce herding pace and allow shade pauses.`)
  }
  else if (windChillC <= coldDangerCeiling) {
    band = 'cold_danger'
    herdingPermitted = Boolean(input.emergencyMove)
    recommendedWindow = 'Shelter-only; move herd only toward windbreak/barn if needed'
    warnings.push(`Cold-stress / hypothermia danger (wind chill ${windChillC} C) for ${species.replace('_', ' ')}.`)
    guidance.push('Prioritize sheltered paddocks, dry bedding, and heated water troughs.')
  }
  else if (windChillC <= coldAlertCeiling) {
    band = 'cold_alert'
    herdingPermitted = true
    recommendedWindow = 'Keep moves brief and sheltered from prevailing wind'
    guidance.push(`Elevated wind chill (${windChillC} C): monitor young stock closely.`)
  }
  else {
    guidance.push(`Thermal comfort optimal (THI ${thi}, wind chill ${windChillC} C).`)
  }

  return {
    species,
    thi,
    windChillC,
    band,
    herdingPermitted,
    recommendedWindow,
    extraWaterLitersPerHeadDay: extraWaterPerHead,
    totalExtraWaterLitersDay: Number((extraWaterPerHead * headCount).toFixed(1)),
    warnings,
    guidance,
  }
}
