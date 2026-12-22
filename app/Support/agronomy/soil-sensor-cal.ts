/**
 * TDR / Capacitance Soil-Moisture Probe Calibration, Drift & PAW% Engine.
 *
 * Applies the Topp (1980) universal dielectric equation with texture & salinity
 * (bulk EC) offsets, detects frozen, air-gapped, or stuck probes, and computes
 * Plant-Available Water (PAW %).
 */

export type SoilTextureClass = 'sand' | 'silt' | 'loam' | 'clay'

export interface SoilSensorCalInput {
  probeId: string
  dielectricPermittivity: number
  soilTempC: number
  bulkEcDsM: number
  texture: SoilTextureClass
  /** How many frames in a row read the same; a stuck probe looks healthy without it. */
  consecutiveIdenticalReadings: number
}

export interface SoilSensorCalResult {
  probeId: string
  probeHealth: 'healthy' | 'frozen_soil' | 'air_gapped' | 'stuck_sensor' | 'salinity_drift' | 'shorted_or_uncalibrated'
  rawToppVwcPct: number
  calibratedVwcPct: number
  fieldCapacityPct: number
  wiltingPointPct: number
  plantAvailableWaterPct: number
  irrigationAdvice: 'no_irrigation' | 'monitor' | 'irrigate_soon' | 'hold_invalid_probe'
  diagnostics: string[]
}

const TEXTURE_BOUNDS: Record<SoilTextureClass, { fc: number, wp: number, offsetPct: number }> = {
  sand: { fc: 16, wp: 5, offsetPct: -0.8 },
  silt: { fc: 33, wp: 14, offsetPct: 0.4 },
  loam: { fc: 31, wp: 13, offsetPct: 0.0 },
  clay: { fc: 42, wp: 22, offsetPct: 1.8 },
}

export function evaluateSoilSensorCalibration(input: SoilSensorCalInput): SoilSensorCalResult {
  const diagnostics: string[] = []
  const normTexture = typeof input.texture === 'string' ? input.texture.trim().toLowerCase() as SoilTextureClass : ('' as SoilTextureClass)
  const bounds = Object.prototype.hasOwnProperty.call(TEXTURE_BOUNDS, normTexture) ? TEXTURE_BOUNDS[normTexture] : undefined

  const probeId = String(input.probeId ?? 'probe').trim().slice(0, 80)
  const invalidNumbers = !Number.isFinite(input.dielectricPermittivity)
    || !Number.isFinite(input.soilTempC)
    || !Number.isFinite(input.bulkEcDsM)
    || input.bulkEcDsM < 0
    || !Number.isFinite(input.consecutiveIdenticalReadings)

  if (!bounds || invalidNumbers) {
    return {
      probeId,
      probeHealth: 'stuck_sensor',
      rawToppVwcPct: 0,
      calibratedVwcPct: 0,
      fieldCapacityPct: bounds?.fc ?? 31,
      wiltingPointPct: bounds?.wp ?? 13,
      plantAvailableWaterPct: 0,
      irrigationAdvice: 'hold_invalid_probe',
      diagnostics: [
        !bounds
          ? `Unknown soil texture "${String(input.texture)}"; expected sand, silt, loam, or clay. Holding irrigation fail-closed.`
          : 'Non-finite or out-of-range soil probe telemetry; holding irrigation fail-closed.',
      ],
    }
  }

  // Physical dielectric permittivity bounds: air = 1.0, pure liquid water at 0 C = 88.0.
  // Readings outside [1.0, 88.0] indicate a shorted rod, broken coax, or uncalibrated ADC and must never clamp to 100% VWC.
  if (input.dielectricPermittivity < 1.0 || input.dielectricPermittivity > 88.0) {
    return {
      probeId,
      probeHealth: 'shorted_or_uncalibrated',
      rawToppVwcPct: 0,
      calibratedVwcPct: 0,
      fieldCapacityPct: bounds.fc,
      wiltingPointPct: bounds.wp,
      plantAvailableWaterPct: 0,
      irrigationAdvice: 'hold_invalid_probe',
      diagnostics: [
        `Dielectric permittivity ${input.dielectricPermittivity} is outside physical range [1.0, 88.0]: suspect shorted TDR probe or uncalibrated ADC; holding irrigation fail-closed.`,
      ],
    }
  }

  // Topp (1980) cubic polynomial: theta = -5.3e-2 + 2.92e-2*e - 5.5e-4*e^2 + 4.3e-6*e^3
  const e = input.dielectricPermittivity
  const rawToppFraction = -0.053 + 0.0292 * e - 0.00055 * e * e + 0.0000043 * e * e * e
  const toppVwc = Math.max(0, Math.min(100, rawToppFraction * 100))
  const rawToppVwcPct = Number(toppVwc.toFixed(2))

  // Salinity correction: high bulk EC (> 1.5 dS/m) inflates apparent capacitance VWC.
  const ecOffsetPct = input.bulkEcDsM > 1.5 ? -((input.bulkEcDsM - 1.5) * 2.2) : 0
  const calibratedVwc = Math.max(0, Math.min(100, toppVwc + bounds.offsetPct + ecOffsetPct))
  const calibratedVwcPct = Number(calibratedVwc.toFixed(2))

  let probeHealth: SoilSensorCalResult['probeHealth'] = 'healthy'
  if (input.soilTempC <= 0.5) {
    probeHealth = 'frozen_soil'
    diagnostics.push(`Soil temperature ${input.soilTempC} C indicates frozen pore water; dielectric VWC reads artificially low.`)
  }
  else if (e < 2.2) {
    probeHealth = 'air_gapped'
    diagnostics.push(`Dielectric permittivity ${e} is near air (1.0); probe may have pulled loose or cracked soil contact.`)
  }
  else if (input.consecutiveIdenticalReadings >= 12) {
    probeHealth = 'stuck_sensor'
    diagnostics.push(`Sensor reported ${input.consecutiveIdenticalReadings} identical consecutive frames; suspect frozen ADC or cable fault.`)
  }
  else if (input.bulkEcDsM >= 3.0) {
    probeHealth = 'salinity_drift'
    diagnostics.push(`High soil bulk EC (${input.bulkEcDsM} dS/m) applied ${ecOffsetPct.toFixed(2)}% salinity compensation.`)
  }

  const pawRaw = ((calibratedVwc - bounds.wp) / (bounds.fc - bounds.wp)) * 100
  const plantAvailableWaterPct = Number(Math.max(0, Math.min(120, pawRaw)).toFixed(1))

  let irrigationAdvice: SoilSensorCalResult['irrigationAdvice'] = 'no_irrigation'
  if (probeHealth === 'frozen_soil' || probeHealth === 'air_gapped' || probeHealth === 'stuck_sensor') {
    irrigationAdvice = 'hold_invalid_probe'
  }
  else if (pawRaw < 45) {
    irrigationAdvice = 'irrigate_soon'
    diagnostics.push(`Plant-available water (${plantAvailableWaterPct}%) fell below 45% trigger for ${normTexture} soil.`)
  }
  else if (pawRaw < 65) {
    irrigationAdvice = 'monitor'
  }
  else {
    diagnostics.push(`Soil moisture optimal (${calibratedVwcPct}% VWC, ${plantAvailableWaterPct}% PAW).`)
  }

  return {
    probeId,
    probeHealth,
    rawToppVwcPct,
    calibratedVwcPct,
    fieldCapacityPct: bounds.fc,
    wiltingPointPct: bounds.wp,
    plantAvailableWaterPct,
    irrigationAdvice,
    diagnostics,
  }
}
