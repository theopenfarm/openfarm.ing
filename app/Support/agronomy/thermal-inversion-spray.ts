/**
 * Radiation Thermal-Inversion, Dead-Calm Drift & Wet-Bulb Delta-T Spray Drift Lockout.
 *
 * Computes vertical temperature gradient (T_10m - T_2m) to detect surface
 * temperature inversions and dead-calm isothermal air where fine spray droplets
 * suspend and drift kilometers off-target. Delta-T, temperature, humidity and wind
 * are held to the limits every spray check shares (spray-limits.ts).
 */

import type { SprayLimitBreach } from './spray-limits'
import { deltaTOf, SPRAY_LIMITS, sprayBreachReason, sprayLimitBreaches } from './spray-limits'

export interface ThermalInversionSprayInput {
  parcelName: string
  tempAt2mC: number
  tempAt10mC: number
  relativeHumidityPct: number
  windSpeedMs: number
  dropletSpectrum: 'fine' | 'medium' | 'coarse' | 'ultra_coarse'
}

export interface ThermalInversionSprayResult {
  parcelName: string
  verticalGradientC: number
  inversionDetected: boolean
  deltaTC: number
  /** The shared spray limits the readings break. */
  limitsBroken: SprayLimitBreach[]
  sprayAllowed: boolean
  riskLevel: 'safe' | 'caution' | 'lockout'
  reasons: string[]
  recommendations: string[]
}

export function evaluateThermalInversionSpray(input: ThermalInversionSprayInput): ThermalInversionSprayResult {
  const invalid = !Number.isFinite(input.tempAt2mC)
    || !Number.isFinite(input.tempAt10mC)
    || !Number.isFinite(input.relativeHumidityPct) || input.relativeHumidityPct < 0 || input.relativeHumidityPct > 100
    || !Number.isFinite(input.windSpeedMs) || input.windSpeedMs < 0

  if (invalid) {
    return {
      parcelName: input.parcelName,
      verticalGradientC: 0,
      inversionDetected: true,
      deltaTC: 0,
      limitsBroken: [],
      sprayAllowed: false,
      riskLevel: 'lockout',
      reasons: ['Non-finite or out-of-range meteorological telemetry; spraying locked out fail-closed.'],
      recommendations: ['Verify 2 m / 10 m temperature mast, hygrometer, and anemometer readings before spraying.'],
    }
  }

  const gradient = input.tempAt10mC - input.tempAt2mC
  const verticalGradientC = Number(gradient.toFixed(2))
  // Dead-calm isothermal air (< 0.8 m/s with gradient >= 0.0 C) suspends fine droplets like an inversion
  const deadCalmIsothermal = input.windSpeedMs < 0.8 && gradient >= 0
  const inversionDetected = gradient > 0.3 || (gradient > 0 && input.windSpeedMs < 1.2) || deadCalmIsothermal
  const readings = { temperatureC: input.tempAt2mC, humidityPct: input.relativeHumidityPct, windSpeedMs: input.windSpeedMs }
  const deltaT = deltaTOf(input.tempAt2mC, input.relativeHumidityPct)
  const deltaTC = Number(deltaT.toFixed(2))
  const limitsBroken = sprayLimitBreaches(readings)

  const reasons: string[] = []
  const recommendations: string[] = []
  let riskLevel: ThermalInversionSprayResult['riskLevel'] = 'safe'

  if (inversionDetected) {
    riskLevel = 'lockout'
    reasons.push(
      deadCalmIsothermal
        ? `Dead-calm isothermal air detected (gradient ${verticalGradientC} C, wind ${input.windSpeedMs} m/s < 0.8 m/s); suspended droplets risk unpredictable off-target drift.`
        : `Surface thermal inversion detected (T_10m - T_2m = +${verticalGradientC} C, wind ${input.windSpeedMs} m/s); suspended droplets risk multi-kilometer off-target drift.`,
    )
    recommendations.push('Hold spraying until solar heating mixes the boundary layer (T_10m - T_2m < 0 C) and steady wind >= 1.2 m/s establishes.')
  }

  if (limitsBroken.length > 0) {
    riskLevel = 'lockout'
    reasons.push(...limitsBroken.map(breach => sprayBreachReason(breach, readings)))
    recommendations.push(`Wait until Delta-T is ${SPRAY_LIMITS.deltaTMinC}-${SPRAY_LIMITS.deltaTMaxC} C, humidity ${SPRAY_LIMITS.humidityMinPct}-${SPRAY_LIMITS.humidityMaxPct}%, the air at most ${SPRAY_LIMITS.temperatureMaxC} C and the wind at most ${SPRAY_LIMITS.windMaxMs} m/s.`)
  }
  else if (deltaT > SPRAY_LIMITS.deltaTCautionC) {
    if (riskLevel === 'safe') riskLevel = 'caution'
    reasons.push(`Elevated Delta-T (${deltaTC} C); evaporation risk heightened for fine/medium nozzles.`)
    if (input.dropletSpectrum === 'fine' || input.dropletSpectrum === 'medium') {
      recommendations.push('Switch to coarse or ultra-coarse JKI 90% air-induction drift-reduction nozzles.')
    }
  }

  if (reasons.length === 0) {
    reasons.push(`Boundary layer stable (gradient ${verticalGradientC} C, Delta-T ${deltaTC} C, wind ${input.windSpeedMs} m/s).`)
  }

  return {
    parcelName: input.parcelName,
    verticalGradientC,
    inversionDetected,
    deltaTC,
    limitsBroken,
    sprayAllowed: riskLevel !== 'lockout',
    riskLevel,
    reasons,
    recommendations,
  }
}
