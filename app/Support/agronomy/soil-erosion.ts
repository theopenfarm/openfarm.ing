/**
 * Soil Erosion Risk (ABAG / RUSLE Universal Soil Loss Equation)
 * & German GAEC 5 (KWasser1 / KWasser2) Slope Protection Guard.
 *
 * A = R * K * L * S * C * P (tonnes soil lost / ha / year)
 */

export interface SoilErosionInput {
  fieldName: string
  slopePercent: number
  slopeLengthM: number
  rainfallErosivityR?: number // typical Central Europe 60-110
  soilErodibilityK?: number // silt loam ~0.45, clay ~0.25, sand ~0.15
  tillageMode: 'moldboard_plow' | 'mulch_till' | 'strip_till' | 'no_till_direct'
  contourFarming?: boolean
  winterCoverCrop?: boolean
  monthNumber?: number // 1..12 (GAEC 5 Dec 1 - Feb 15 plowing restriction)
}

export interface SoilErosionVerdict {
  fieldName: string
  estimatedSoilLossTonnesHaYr: number
  kwasserClass: 'KWasser0_low' | 'KWasser1_moderate' | 'KWasser2_high'
  gaec5PlowingPermitted: boolean
  blocks: string[]
  recommendations: string[]
}

const TILLAGE_C_FACTOR: Record<SoilErosionInput['tillageMode'], number> = {
  moldboard_plow: 0.35,
  mulch_till: 0.16,
  strip_till: 0.10,
  no_till_direct: 0.05,
}

export function evaluateSoilErosion(input: SoilErosionInput): SoilErosionVerdict {
  const rawSlope = Number(input.slopePercent)
  const rawLength = Number(input.slopeLengthM)
  const rawR = Number(input.rainfallErosivityR ?? 80)
  const rawK = Number(input.soilErodibilityK ?? 0.38)
  const slope = Math.max(0.1, Number.isFinite(rawSlope) ? rawSlope : 5)
  const length = Math.max(10, Number.isFinite(rawLength) ? rawLength : 100)
  const R = Math.max(20, Number.isFinite(rawR) ? rawR : 80)
  const K = Math.max(0.05, Math.min(0.7, Number.isFinite(rawK) ? rawK : 0.38))

  // Standard RUSLE LS approximation
  const theta = Math.atan(slope / 100)
  const L = (length / 22.13) ** 0.4
  const S = slope < 9 ? 10.8 * Math.sin(theta) + 0.03 : 16.8 * Math.sin(theta) - 0.5
  const effectiveTillageMode: SoilErosionInput['tillageMode'] = Object.prototype.hasOwnProperty.call(TILLAGE_C_FACTOR, input.tillageMode)
    ? input.tillageMode
    : 'moldboard_plow'
  const tillageC = TILLAGE_C_FACTOR[effectiveTillageMode]
  const C = tillageC * (input.winterCoverCrop ? 0.65 : 1.0)
  const P = input.contourFarming ? 0.6 : 1.0

  const loss = Number((R * K * L * S * C * P).toFixed(2))
  let kwasserClass: SoilErosionVerdict['kwasserClass'] = 'KWasser0_low'
  if (slope >= 9 || loss >= 10)
    kwasserClass = 'KWasser2_high'
  else if (slope >= 4 || loss >= 4)
    kwasserClass = 'KWasser1_moderate'

  const month = Number(input.monthNumber ?? new Date().getUTCMonth() + 1)
  const inWinterBanWindow = month === 12 || month === 1 || month === 2
  const blocks: string[] = []
  const recs: string[] = []

  if (kwasserClass === 'KWasser2_high' && effectiveTillageMode === 'moldboard_plow')
    blocks.push('GAEC 5 (KWasser2): Moldboard plowing is prohibited on steep erosion-prone slopes; switch to mulch-till or no-till.')
  if (kwasserClass === 'KWasser1_moderate' && effectiveTillageMode === 'moldboard_plow' && inWinterBanWindow && !input.contourFarming)
    blocks.push('GAEC 5 (KWasser1): Winter plowing (Dec-Feb) is blocked without contour strips or immediate sowing.')

  if (loss > 4)
    recs.push(`Estimated loss ${loss} t/ha/yr: adopt mulch/strip tillage, winter cover crop, and contour tracks to hold soil loss < 3 t/ha/yr.`)
  else
    recs.push(`Low erosion risk (${loss} t/ha/yr, ${kwasserClass}).`)

  return {
    fieldName: input.fieldName.trim().slice(0, 120),
    estimatedSoilLossTonnesHaYr: loss,
    kwasserClass,
    gaec5PlowingPermitted: blocks.length === 0,
    blocks,
    recommendations: recs,
  }
}
