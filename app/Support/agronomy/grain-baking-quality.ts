/**
 * German Milling Wheat Baking-Grade Classifier (E / A / B / C / Feed),
 * Hagberg Falling Number Sprout-Damage Check & Quality Premium Calculator.
 */

export interface GrainBakingQualityInput {
  lotId: string
  crudeProteinPct: number
  hagbergFallingNumberSec: number
  zelenySedimentationMl: number
  hectoliterWeightKgHl: number
  moisturePct: number
  baseMarketPriceEurPerTonne: number
  tonnes: number
}

export interface GrainBakingQualityResult {
  lotId: string
  grade: 'E' | 'A' | 'B' | 'C' | 'Feed'
  sproutDamaged: boolean
  moistureDeductionEurPerTonne: number
  qualityAdjustmentEurPerTonne: number
  netPriceEurPerTonne: number
  totalLotValueEur: number
  notes: string[]
}

export function evaluateGrainBakingQuality(input: GrainBakingQualityInput): GrainBakingQualityResult {
  const notes: string[] = []
  const sproutDamaged = input.hagbergFallingNumberSec < 220

  let grade: GrainBakingQualityResult['grade'] = 'Feed'
  let qualityAdjustmentEurPerTonne = -22

  if (!sproutDamaged && input.hectoliterWeightKgHl >= 76) {
    if (input.crudeProteinPct >= 14.0 && input.hagbergFallingNumberSec >= 280 && input.zelenySedimentationMl >= 45 && input.hectoliterWeightKgHl >= 79) {
      grade = 'E'
      qualityAdjustmentEurPerTonne = 24
      notes.push('Meets Elite (E-Weizen) milling specifications.')
    }
    else if (input.crudeProteinPct >= 13.0 && input.hagbergFallingNumberSec >= 250 && input.zelenySedimentationMl >= 35 && input.hectoliterWeightKgHl >= 77) {
      grade = 'A'
      qualityAdjustmentEurPerTonne = 12
      notes.push('Meets Quality A-Weizen baking specifications.')
    }
    else if (input.crudeProteinPct >= 11.5 && input.hagbergFallingNumberSec >= 220 && input.zelenySedimentationMl >= 25) {
      grade = 'B'
      qualityAdjustmentEurPerTonne = 0
      notes.push('Meets Standard Bread Wheat (B-Weizen) specifications.')
    }
    else {
      grade = 'C'
      qualityAdjustmentEurPerTonne = -12
      notes.push('Classified as C-Weizen (biscuit/starch grade) due to lower protein or sedimentation.')
    }
  }
  else {
    grade = 'Feed'
    qualityAdjustmentEurPerTonne = -25
    if (sproutDamaged) {
      notes.push(`Hagberg Falling Number ${input.hagbergFallingNumberSec} s is below 220 s; lot downgraded to Feed due to pre-harvest sprout damage.`)
    }
    if (input.hectoliterWeightKgHl < 76) {
      notes.push(`Hectoliter weight ${input.hectoliterWeightKgHl} kg/hL is below 76 kg/hL milling minimum.`)
    }
  }

  // Standard German grain trade drying deduction above 14.5% moisture
  const excessMoisture = Math.max(0, input.moisturePct - 14.5)
  const moistureDeductionEurPerTonne = Number((excessMoisture * 4.5).toFixed(2))
  if (excessMoisture > 0) {
    notes.push(`Grain moisture ${input.moisturePct}% exceeds 14.5% trade standard; drying deduction EUR ${moistureDeductionEurPerTonne}/t applied.`)
  }

  const netPriceEurPerTonne = Number(Math.max(0, input.baseMarketPriceEurPerTonne + qualityAdjustmentEurPerTonne - moistureDeductionEurPerTonne).toFixed(2))
  const totalLotValueEur = Number((netPriceEurPerTonne * input.tonnes).toFixed(2))

  return {
    lotId: input.lotId,
    grade,
    sproutDamaged,
    moistureDeductionEurPerTonne,
    qualityAdjustmentEurPerTonne,
    netPriceEurPerTonne,
    totalLotValueEur,
    notes,
  }
}
