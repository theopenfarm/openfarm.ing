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
  if (base <= 0 || width <= 0) return false
  const ratio = width / base
  return Math.abs(ratio - Math.round(ratio)) < 0.03
}

export function evaluateCtfTramline(input: CtfTramlineInput): CtfTramlineEvaluation {
  const base = Math.max(3, input.baseModuleWidthM)
  const mismatchedImplements: string[] = []
  if (!isCleanMultiple(input.combineHeaderWidthM, base)) mismatchedImplements.push(`Combine header (${input.combineHeaderWidthM} m) not a multiple of ${base} m`)
  if (!isCleanMultiple(input.seedDrillWidthM, base)) mismatchedImplements.push(`Seed drill (${input.seedDrillWidthM} m) not a multiple of ${base} m`)
  if (!isCleanMultiple(input.sprayerBoomWidthM, base)) mismatchedImplements.push(`Sprayer boom (${input.sprayerBoomWidthM} m) not a multiple of ${base} m`)

  const aligned = mismatchedImplements.length === 0
  // Two wheel tracks per base module width if aligned; random traffic typically wheels 65-85% of soil
  const wheeledAreaPct = aligned
    ? Number(Math.min(50, ((2 * Math.max(0.3, input.tireTrackWidthM)) / base) * 100).toFixed(1))
    : Number(Math.min(85, 45 + mismatchedImplements.length * 14).toFixed(1))
  const untrackedSoilPct = Number((100 - wheeledAreaPct).toFixed(1))

  const estimatedYieldUpliftPct = aligned ? Number(Math.max(2, (85 - wheeledAreaPct) * 0.1).toFixed(1)) : 0
  const estimatedDieselSavingsLitersPerYear = aligned ? Math.round(Math.max(0, input.arableHectares) * 14) : 0

  return {
    aligned,
    wheeledAreaPct,
    untrackedSoilPct,
    mismatchedImplements,
    estimatedYieldUpliftPct,
    estimatedDieselSavingsLitersPerYear,
    guidance: aligned
      ? `CTF aligned on ${base} m tramlines (${untrackedSoilPct}% permanently uncompacted soil).`
      : `Implement widths break CTF alignment (${mismatchedImplements.join('; ')}). Standardize on ${base} m multiples.`,
  }
}
