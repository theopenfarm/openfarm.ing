import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EASA Operational Weather, Rotor-Icing, Density-Altitude Derating, Geomagnetic
 * Solar-Storm (Kp-Index) GNSS Integrity & Civil-Twilight Transition Gate
 * (Reg. (EU) 2019/947 UAS.OPEN.060 / UAS.SPEC.050, SERA.5005, SORA OSO #23/#24).
 */

export interface WeatherIcingNotamInput {
  ambientTempC: number
  dewPointC: number
  visiblePrecipitationOrFreezingFog: boolean
  certifiedDeIcingEquipped: boolean
  measuredGustMs: number
  aircraftMaxDemonstratedWindMs: number
  /** Pressure/density altitude (m MSL) & estimated hover thrust margin (%). */
  densityAltitudeM: number
  hoverThrustMarginPct: number
  /** NOAA/GFZ planetary geomagnetic Kp index (0-9; >= 5 G1 storm degrades RTK/GNSS). */
  geomagneticKpIndex: number
  precisionRtkOrBvlosMission: boolean
  /** True when planned landing extends past evening civil twilight into night. */
  extendsPastCivilTwilight: boolean
  nightAuthAndGreenStrobeVerified?: boolean
}

export interface WeatherIcingNotamVerdict {
  standard: 'EASA-SORA-OSO23-24-Weather-Icing-Kp-v1'
  goForLaunch: boolean
  icingRisk: 'none' | 'moderate_watch' | 'severe_lockout'
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateWeatherIcingAndKp(input: WeatherIcingNotamInput): WeatherIcingNotamVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Implementing Regulation (EU) 2019/947 UAS.OPEN.060 & UAS.SPEC.050 (Operational Weather Limitations)',
    'EASA SORA 2.5 OSO #23 & #24 (Environmental Conditions & Adverse Weather Qualification)',
    'SERA.5005 & UAS.OPEN.060(2)(g) (Civil Twilight Transition & Night Anti-Collision Light)',
  ]

  const spreadC = input.ambientTempC - input.dewPointC
  let icingRisk: WeatherIcingNotamVerdict['icingRisk'] = 'none'
  if (input.ambientTempC <= 4 && (spreadC <= 3 || input.visiblePrecipitationOrFreezingFog)) {
    icingRisk = 'severe_lockout'
    if (!input.certifiedDeIcingEquipped) {
      violations.push(`SORA OSO #24 rotor-icing lockout: OAT ${input.ambientTempC} C with dew-point spread ${spreadC.toFixed(1)} C (or freezing fog/precip) creates rapid propeller rime icing without certified de-icing.`)
    }
  }
  else if (input.ambientTempC <= 6 && spreadC <= 4) {
    icingRisk = 'moderate_watch'
    warnings.push(`Elevated moisture/icing watch (OAT ${input.ambientTempC} C, spread ${spreadC.toFixed(1)} C): inspect leading edges after every sortie.`)
  }

  if (input.measuredGustMs > input.aircraftMaxDemonstratedWindMs) {
    violations.push(`AFM wind exceedance: measured gusts (${input.measuredGustMs} m/s) exceed aircraft maximum demonstrated wind (${input.aircraftMaxDemonstratedWindMs} m/s).`)
  }

  if (input.hoverThrustMarginPct < 20) {
    violations.push(`Density-altitude payload limit: hover thrust margin (${input.hoverThrustMarginPct}% at ${input.densityAltitudeM} m DA) is below the 20% safety floor; reduce payload mass.`)
  }
  else if (input.densityAltitudeM > 1500 && input.hoverThrustMarginPct < 30) {
    warnings.push(`High density altitude (${input.densityAltitudeM} m): hover margin is ${input.hoverThrustMarginPct}%; monitor ESC/motor temperatures closely.`)
  }

  if (input.geomagneticKpIndex >= 6 && input.precisionRtkOrBvlosMission) {
    violations.push(`Geomagnetic storm lockout (Kp=${input.geomagneticKpIndex} >= 6): severe ionospheric scintillation compromises RTK/GNSS integrity for precision or BVLOS flights.`)
  }
  else if (input.geomagneticKpIndex >= 5) {
    warnings.push(`Minor geomagnetic storm active (Kp=${input.geomagneticKpIndex}): expect degraded GNSS/RTK convergence and monitor spoofing/drift alarms.`)
  }

  if (input.extendsPastCivilTwilight && input.nightAuthAndGreenStrobeVerified !== true) {
    violations.push('SERA.5005 / UAS.OPEN.060(2)(g): flight extends past evening civil twilight without verified night authorisation and active green flashing anti-collision light.')
  }

  const core = {
    standard: 'EASA-SORA-OSO23-24-Weather-Icing-Kp-v1' as const,
    goForLaunch: violations.length === 0,
    icingRisk,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
