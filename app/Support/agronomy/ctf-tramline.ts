/**
 * Controlled-Traffic Farming (CTF) Tramline Alignment & Soil-Area Preservation Planner.
 */

export interface CtfTramlineInput {
  baseModuleWidthM: number // e.g. 6, 9, 12
  combineHeaderWidthM: number
  seedDrillWidthM: number
  sprayerBoomWidthM: number
  tireTrackWidthM: number // single wheel track width (e.g. 0.6 m)
  arableHectares: number
}

export interface CtfTramlineEvaluation {
  aligned: boolean
  wheeledAreaPct: number
  untrackedSoilPct: number
  mismatchedImplements: string[]
  estimatedYieldUpliftPct: number
  estimatedDieselSavingsLitersPerYear: number
  guidance: string
}

function isCleanMultiple(width: number, base: number): boolean {
  if (!Number.isFinite(base) || !Number.isFinite(width) || base <= 0 || width <= 0) return false
  const ratio = width / base
  const nearest = Math.round(ratio)
  // Reject sub-multiples (e.g. 0.2 m / 9 m -> nearest === 0)
  if (nearest < 1) return false
  return Math.abs(ratio - nearest) < 0.03
}

export function evaluateCtfTramline(input: CtfTramlineInput): CtfTramlineEvaluation {
  const valid = Number.isFinite(input.baseModuleWidthM) && input.baseModuleWidthM >= 3
    && Number.isFinite(input.combineHeaderWidthM) && input.combineHeaderWidthM > 0
    && Number.isFinite(input.seedDrillWidthM) && input.seedDrillWidthM > 0
    && Number.isFinite(input.sprayerBoomWidthM) && input.sprayerBoomWidthM > 0
    && Number.isFinite(input.tireTrackWidthM) && input.tireTrackWidthM > 0
    && Number.isFinite(input.arableHectares) && input.arableHectares >= 0

  if (!valid) {
    return {
      aligned: false,
      wheeledAreaPct: 85,
      untrackedSoilPct: 15,
      mismatchedImplements: ['Non-finite or invalid implement width parameters'],
      estimatedYieldUpliftPct: 0,
      estimatedDieselSavingsLitersPerYear: 0,
      guidance: 'Provide valid positive finite implement widths and base CTF module (>= 3 m).',
    }
  }

  const base = input.baseModuleWidthM
  const mismatchedImplements: string[] = []
  if (!isCleanMultiple(input.combineHeaderWidthM, base)) mismatchedImplements.push(`Combine header (${input.combineHeaderWidthM} m) not a >= 1x multiple of ${base} m`)
  if (!isCleanMultiple(input.seedDrillWidthM, base)) mismatchedImplements.push(`Seed drill (${input.seedDrillWidthM} m) not a >= 1x multiple of ${base} m`)
  if (!isCleanMultiple(input.sprayerBoomWidthM, base)) {
    mismatchedImplements.push(`Sprayer boom (${input.sprayerBoomWidthM} m) not a >= 1x multiple of ${base} m`)
  }
  else {
    // Even boom/drill ratio (e.g. 24 m boom on 12 m drill) requires a half-width start pass or tramlines shift off center
    const boomToDrillRatio = input.sprayerBoomWidthM / input.seedDrillWidthM
    const roundedRatio = Math.round(boomToDrillRatio)
    if (roundedRatio >= 2 && Math.abs(boomToDrillRatio - roundedRatio) < 0.03 && roundedRatio % 2 === 0) {
      mismatchedImplements.push(`Sprayer boom (${input.sprayerBoomWidthM} m) is an even (${roundedRatio}x) multiple of seed drill (${input.seedDrillWidthM} m); requires asymmetric half-width headland pass to align tramlines`)
    }
  }

  const aligned = mismatchedImplements.length === 0
  // Two wheel tracks per base module width if aligned; random traffic typically wheels 65-85% of soil
  const wheeledAreaPct = aligned
    ? Number(Math.min(50, ((2 * Math.max(0.3, input.tireTrackWidthM)) / base) * 100).toFixed(1))
    : Number(Math.min(85, 45 + mismatchedImplements.length * 14).toFixed(1))
  const untrackedSoilPct = Number((100 - wheeledAreaPct).toFixed(1))

  const estimatedYieldUpliftPct = aligned ? Number(Math.max(2, (85 - wheeledAreaPct) * 0.1).toFixed(1)) : 0
  const estimatedDieselSavingsLitersPerYear = aligned ? Math.round(input.arableHectares * 14) : 0

  return {
    aligned,
    wheeledAreaPct,
    untrackedSoilPct,
    mismatchedImplements,
    estimatedYieldUpliftPct,
    estimatedDieselSavingsLitersPerYear,
    guidance: aligned
      ? `CTF aligned on ${base} m tramlines (${untrackedSoilPct}% permanently uncompacted soil).`
      : `Implement widths break CTF alignment (${mismatchedImplements.join('; ')}). Standardize on odd ${base} m multiples.`,
  }
}
