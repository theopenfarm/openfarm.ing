/**
 * Radiation Thermal-Inversion, Dead-Calm Drift & Wet-Bulb Delta-T Spray Drift Lockout.
 *
 * Computes vertical temperature gradient (T_10m - T_2m) to detect surface
 * temperature inversions and dead-calm isothermal air where fine spray droplets
 * suspend and drift kilometers off-target, plus wet-bulb Delta-T (2-8 C ideal).
 */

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
  sprayAllowed: boolean
  riskLevel: 'safe' | 'caution' | 'lockout'
  reasons: string[]
  recommendations: string[]
}

function estimateWetBulbC(tempC: number, rhPct: number): number {
  const rh = Math.max(5, Math.min(100, rhPct))
  // Stull (2011) empirical wet-bulb approximation
  return tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
    + Math.atan(tempC + rh)
    - Math.atan(rh - 1.676331)
    + 0.00391838 * (rh ** 1.5) * Math.atan(0.023101 * rh)
    - 4.686035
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
      sprayAllowed: false,
      riskLevel: 'lockout',
      reasons: ['Non-finite or out-of-range meteorological telemetry; spraying locked out fail-closed.'],
      recommendations: ['Verify 2 m / 10 m temperature mast, hygrometer, and anemometer readings before spraying.'],
    }
  }

  const verticalGradientC = Number((input.tempAt10mC - input.tempAt2mC).toFixed(2))
  // Dead-calm isothermal air (< 0.8 m/s with gradient >= 0.0 C) suspends fine droplets like an inversion
  const deadCalmIsothermal = input.windSpeedMs < 0.8 && verticalGradientC >= 0.0
  const inversionDetected = verticalGradientC > 0.3 || (verticalGradientC > 0.0 && input.windSpeedMs < 1.2) || deadCalmIsothermal
  const wetBulbC = estimateWetBulbC(input.tempAt2mC, input.relativeHumidityPct)
  const deltaTC = Number(Math.max(0, input.tempAt2mC - wetBulbC).toFixed(2))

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

  if (deltaTC > 10.0) {
    riskLevel = 'lockout'
    reasons.push(`Delta-T ${deltaTC} C exceeds 10 C ceiling; rapid droplet evaporation causes severe drift and poor leaf uptake.`)
    recommendations.push('Delay application until cooler evening or morning conditions with Delta-T between 2 C and 8 C.')
  }
  else if (deltaTC > 8.0) {
    if (riskLevel === 'safe') riskLevel = 'caution'
    reasons.push(`Elevated Delta-T (${deltaTC} C); evaporation risk heightened for fine/medium nozzles.`)
    if (input.dropletSpectrum === 'fine' || input.dropletSpectrum === 'medium') {
      recommendations.push('Switch to coarse or ultra-coarse JKI 90% air-induction drift-reduction nozzles.')
    }
  }
  else if (deltaTC < 2.0) {
    if (riskLevel === 'safe') riskLevel = 'caution'
    reasons.push(`Low Delta-T (${deltaTC} C) indicates high humidity / fog; watch for poor drying or inversion persistence.`)
  }

  if (input.windSpeedMs > 5.0) {
    riskLevel = 'lockout'
    reasons.push(`Wind speed ${input.windSpeedMs} m/s exceeds 5.0 m/s spraying limit.`)
    recommendations.push('Suspend boom spraying until wind drops below 5.0 m/s.')
  }

  if (reasons.length === 0) {
    reasons.push(`Boundary layer stable (gradient ${verticalGradientC} C, Delta-T ${deltaTC} C, wind ${input.windSpeedMs} m/s).`)
  }

  return {
    parcelName: input.parcelName,
    verticalGradientC,
    inversionDetected,
    deltaTC,
    sprayAllowed: riskLevel !== 'lockout',
    riskLevel,
    reasons,
    recommendations,
  }
}
