import type { JkiDriftClass } from './pflschg-gate'
import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German BVL Surface-Water Drift Matrix (NW605-1, NW606, NW607-1, NW608, NW609, NW642),
 * PflSchAnwV §4a Permanent Green Cover Strip, NW701/NW706 Slope Runoff, and Treated-Seed
 * Pneumatic Planter Dust-Deflector & Heubach Abrasion Limit (NH677-NH681).
 */

export const BVL_NW_CODES = ['NW642', 'NW605_1', 'NW606', 'NW607_1', 'NW608', 'NW609'] as const
export type BvlNwCode = typeof BVL_NW_CODES[number]

export interface DriftWaterMatrixInput {
  nwConditionCode: BvlNwCode
  installedJkiDriftClassPct: JkiDriftClass
  /** Label standard distance without drift reduction (m, e.g. 5, 10, 15, 20). */
  labelBaseDistanceM: number
  /** Label distance allowed at 50%, 75%, 90% JKI drift-reduction class (when applicable). */
  labelDistanceAt50PctM?: number
  labelDistanceAt75PctM?: number
  labelDistanceAt90PctM?: number
  actualWaterwayDistanceM: number
  /** PflSchAnwV §4a: continuous closed green cover strip along top of bank (floor 5 m vs 10 m). */
  permanentGreenStripAlongWater: boolean
  /** Field slope toward surface water (%). */
  slopeTowardWaterPercent: number
  vegetatedRunoffStripM?: number
  /** Treated-seed sowing check (JKI / BVL NH677-NH681 pneumatic planter deflector & Heubach dust). */
  sowingTreatedSeed: boolean
  pneumaticPlanterDeflectorInstalled?: boolean
  seedHeubachDustGPer100kSeeds?: number
  windSpeedAtSowingMs?: number
}

export interface DriftWaterMatrixVerdict {
  standard: 'DE-BVL-NW605-642-Heubach-v1'
  permitted: boolean
  effectiveMinWaterwayDistanceM: number
  statutoryBankFloorM: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateDriftWaterAndSeedDust(input: DriftWaterMatrixInput): DriftWaterMatrixVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'BVL NW605-1 / NW606 / NW607-1 / NW608 / NW609 / NW642 Surface-Water Buffer Matrix',
    'PflSchAnwV §4a (10 m / 5 m Statutory Waterway Bank Distance)',
    'BVL NW701 / NW706 (20 m Vegetated Runoff Strip on > 2% Slopes)',
    'BVL NH677-NH681 / JKI Pneumatic Planter Dust Deflector & Heubach <= 0.75 g/100k Seeds',
  ]

  const statutoryBankFloorM = input.permanentGreenStripAlongWater ? 5 : 10
  let labelRequiredM = input.labelBaseDistanceM

  if (input.nwConditionCode === 'NW606' || input.nwConditionCode === 'NW608') {
    // Fixed distance regardless of nozzle class
    labelRequiredM = input.labelBaseDistanceM
  }
  else if (input.nwConditionCode === 'NW607_1' || input.nwConditionCode === 'NW609') {
    if (input.installedJkiDriftClassPct < 75) {
      violations.push(`BVL ${input.nwConditionCode}: requires at least 75% JKI drift-reduction nozzles (installed: ${input.installedJkiDriftClassPct}%).`)
    }
    labelRequiredM = input.installedJkiDriftClassPct >= 90
      ? (input.labelDistanceAt90PctM ?? input.labelBaseDistanceM)
      : (input.labelDistanceAt75PctM ?? input.labelBaseDistanceM)
  }
  else if (input.nwConditionCode === 'NW605_1') {
    if (input.installedJkiDriftClassPct >= 90 && input.labelDistanceAt90PctM !== undefined)
      labelRequiredM = input.labelDistanceAt90PctM
    else if (input.installedJkiDriftClassPct >= 75 && input.labelDistanceAt75PctM !== undefined)
      labelRequiredM = input.labelDistanceAt75PctM
    else if (input.installedJkiDriftClassPct >= 50 && input.labelDistanceAt50PctM !== undefined)
      labelRequiredM = input.labelDistanceAt50PctM
  }

  const effectiveMinWaterwayDistanceM = Math.max(statutoryBankFloorM, labelRequiredM)
  if (input.actualWaterwayDistanceM < effectiveMinWaterwayDistanceM) {
    violations.push(`BVL ${input.nwConditionCode} / PflSchAnwV §4a: actual waterway distance (${input.actualWaterwayDistanceM} m) is below required ${effectiveMinWaterwayDistanceM} m (statutory bank floor ${statutoryBankFloorM} m, label ${labelRequiredM} m).`)
  }

  if (input.slopeTowardWaterPercent > 2 && (input.vegetatedRunoffStripM ?? 0) < 20) {
    violations.push(`BVL NW701/NW706: slope toward water is ${input.slopeTowardWaterPercent}% (> 2%) without a 20 m vegetated runoff filter strip (recorded: ${input.vegetatedRunoffStripM ?? 0} m).`)
  }

  if (input.sowingTreatedSeed) {
    requireFacts('treated seed is sown', {
      pneumaticPlanterDeflectorInstalled: input.pneumaticPlanterDeflectorInstalled,
      seedHeubachDustGPer100kSeeds: input.seedHeubachDustGPer100kSeeds,
      windSpeedAtSowingMs: input.windSpeedAtSowingMs,
    })
    if (input.pneumaticPlanterDeflectorInstalled !== true) {
      violations.push('BVL NH677-NH681 / JKI: pneumatic vacuum planters sowing treated seed require a JKI-listed >= 90% exhaust-air dust deflector directing air into the furrow.')
    }
    if (!(input.seedHeubachDustGPer100kSeeds! <= 0.75)) {
      violations.push(`JKI Heubach seed-abrasion dust (${input.seedHeubachDustGPer100kSeeds} g/100,000 seeds) exceeds the 0.75 g statutory pollinator-protection limit; do not sow this seed lot.`)
    }
    if (!(input.windSpeedAtSowingMs! <= 5)) {
      violations.push(`BVL NH681: sowing treated seed is prohibited at wind speeds > 5.0 m/s (measured: ${input.windSpeedAtSowingMs} m/s) to prevent insecticide dust drift onto flowering margins.`)
    }
  }

  const core = {
    standard: 'DE-BVL-NW605-642-Heubach-v1' as const,
    nwConditionCode: input.nwConditionCode,
    permitted: violations.length === 0,
    effectiveMinWaterwayDistanceM,
    statutoryBankFloorM,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
