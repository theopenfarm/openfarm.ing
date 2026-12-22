/**
 * Hops Trellis Wind-Load Safety Factor, Downy Mildew (Pseudoperonospora humuli)
 * & Vertical Air-Blast Sprayer Drift Buffer Guard.
 */

import { SPRAY_LIMITS } from './spray-limits'

export interface HopsTrellisInput {
  trellisHeightM: number
  canopyWetFromRain: boolean
  forecastGustKmh: number
  anchorCableAgeYears: number
  meanTempC: number
  leafWetnessHours24h: number
  sprayerWindSpeedMs: number
  distanceToWaterOrDwellingM: number
}

export interface HopsTrellisEvaluation {
  trellisSafetyFactor: number
  wireCollapseRisk: 'low' | 'elevated' | 'critical'
  downyMildewRisk: 'low' | 'moderate' | 'high'
  requiredDriftBufferM: number
  sprayCleared: boolean
  advisories: string[]
}

export function evaluateHopsTrellis(input: HopsTrellisInput): HopsTrellisEvaluation {
  const advisories: string[] = []
  const numericsOk = [
    input.trellisHeightM,
    input.forecastGustKmh,
    input.anchorCableAgeYears,
    input.meanTempC,
    input.leafWetnessHours24h,
    input.sprayerWindSpeedMs,
    input.distanceToWaterOrDwellingM,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.trellisHeightM > 0
    && input.forecastGustKmh >= 0
    && input.anchorCableAgeYears >= 0
    && input.leafWetnessHours24h >= 0 && input.leafWetnessHours24h <= 24
    && input.sprayerWindSpeedMs >= 0
    && input.distanceToWaterOrDwellingM >= 0

  if (!numericsOk) {
    return {
      trellisSafetyFactor: 0,
      wireCollapseRisk: 'critical',
      downyMildewRisk: 'high',
      requiredDriftBufferM: 30,
      sprayCleared: false,
      advisories: ['Non-finite or negative wind/weather/trellis/buffer sensor telemetry: hop-yard entry and vertical spraying blocked fail-closed.'],
    }
  }
  const height = Math.max(4, input.trellisHeightM)
  const gust = Math.max(0, input.forecastGustKmh)
  // Dynamic wind load scales with v^2, canopy wetness (+30% mass/drag), and cable fatigue
  const wetMult = input.canopyWetFromRain ? 1.32 : 1.0
  const agePenalty = Math.max(0.7, 1 - Math.max(0, input.anchorCableAgeYears - 10) * 0.025)
  const loadIndex = ((gust / 65) ** 2) * (height / 7) * wetMult
  const safetyFactor = agePenalty / Math.max(0.15, loadIndex)
  const trellisSafetyFactor = Number(safetyFactor.toFixed(2))

  let wireCollapseRisk: HopsTrellisEvaluation['wireCollapseRisk'] = 'low'
  if (safetyFactor < 0.85) {
    wireCollapseRisk = 'critical'
    advisories.push(`Critical hop-trellis wire collapse risk (SF ${trellisSafetyFactor}, gusts ${gust} km/h on wet canopy): evacuate yard and inspect perimeter anchors post-storm.`)
  }
  else if (safetyFactor < 1.15) {
    wireCollapseRisk = 'elevated'
    advisories.push(`Elevated trellis wind load (SF ${trellisSafetyFactor}): check turnbuckle tension on windward edge poles.`)
  }

  // Pseudoperonospora humuli thrives at 16-24 C with >= 8 h leaf wetness
  let downyMildewRisk: HopsTrellisEvaluation['downyMildewRisk'] = 'low'
  if (input.meanTempC >= 15 && input.meanTempC <= 26 && input.leafWetnessHours24h >= 10) {
    downyMildewRisk = 'high'
    advisories.push('High Pseudoperonospora humuli infection pressure: schedule protective fungicide once wind drops below 3 m/s.')
  }
  else if (input.meanTempC >= 13 && input.leafWetnessHours24h >= 6) {
    downyMildewRisk = 'moderate'
  }

  // High vertical air-blast sprayers require larger drift buffer (JKI 90% nozzles still need >= 15-30 m in gusts)
  const requiredDriftBufferM = input.sprayerWindSpeedMs > 3.5 ? 30 : input.sprayerWindSpeedMs > 2.5 ? 20 : 10
  const sprayCleared = input.sprayerWindSpeedMs <= SPRAY_LIMITS.windMaxMs && input.distanceToWaterOrDwellingM >= requiredDriftBufferM
  if (!sprayCleared) {
    advisories.push(`Vertical air-blast spray blocked: wind ${input.sprayerWindSpeedMs} m/s requires >= ${requiredDriftBufferM} m buffer (available ${input.distanceToWaterOrDwellingM} m).`)
  }

  return {
    trellisSafetyFactor,
    wireCollapseRisk,
    downyMildewRisk,
    requiredDriftBufferM,
    sprayCleared,
    advisories,
  }
}
