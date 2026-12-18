/**
 * On-Farm Split-Field Strip-Trial (Streifenversuch) Paired t-Test Yield & ROI Analyzer.
 *
 * Helps farmers verify whether a new variety, biostimulant, or drone spot-treatment
 * strip delivered a statistically significant yield/margin gain vs. soil variation.
 */

export interface StripTrialPair {
  stripLabel: string
  controlYieldDtHa: number
  treatmentYieldDtHa: number
}

export interface StripTrialInput {
  trialName: string
  cropPriceEurPerDt: number
  extraTreatmentCostEurHa: number
  pairs: StripTrialPair[]
}

export interface StripTrialResult {
  trialName: string
  replications: number
  meanControlDtHa: number
  meanTreatmentDtHa: number
  meanDeltaDtHa: number
  standardErrorDtHa: number
  tStatistic: number
  statisticallySignificantP05: boolean
  grossRevenueGainEurHa: number
  netRoiEurHa: number
  verdict: string
}

// Two-tailed critical t-value at alpha = 0.05 by degrees of freedom (1..30)
const T_CRIT_05: Record<number, number> = {
  1: 12.71,
  2: 4.30,
  3: 3.18,
  4: 2.78,
  5: 2.57,
  6: 2.45,
  7: 2.36,
  8: 2.31,
  9: 2.26,
  10: 2.23,
  11: 2.20,
  12: 2.18,
  13: 2.16,
  14: 2.14,
  15: 2.13,
  16: 2.12,
  17: 2.11,
  18: 2.10,
  19: 2.09,
  20: 2.09,
  25: 2.06,
  30: 2.04,
}

export function analyzeStripTrial(input: StripTrialInput): StripTrialResult {
  const pairs = input.pairs
  const n = pairs.length
  if (n < 2) {
    const single = pairs[0]
    const delta = single ? Number((single.treatmentYieldDtHa - single.controlYieldDtHa).toFixed(2)) : 0
    return {
      trialName: input.trialName.trim().slice(0, 120),
      replications: n,
      meanControlDtHa: single?.controlYieldDtHa ?? 0,
      meanTreatmentDtHa: single?.treatmentYieldDtHa ?? 0,
      meanDeltaDtHa: delta,
      standardErrorDtHa: 0,
      tStatistic: 0,
      statisticallySignificantP05: false,
      grossRevenueGainEurHa: Number((delta * input.cropPriceEurPerDt).toFixed(2)),
      netRoiEurHa: Number((delta * input.cropPriceEurPerDt - input.extraTreatmentCostEurHa).toFixed(2)),
      verdict: 'Need at least 2 paired replications to compute statistical significance.',
    }
  }

  const diffs = pairs.map(p => p.treatmentYieldDtHa - p.controlYieldDtHa)
  const meanControl = pairs.reduce((s, p) => s + p.controlYieldDtHa, 0) / n
  const meanTreat = pairs.reduce((s, p) => s + p.treatmentYieldDtHa, 0) / n
  const meanDiff = diffs.reduce((s, d) => s + d, 0) / n
  const variance = diffs.reduce((s, d) => s + (d - meanDiff) ** 2, 0) / (n - 1)
  const se = Math.sqrt(variance / n)
  const tStat = se > 1e-6 ? meanDiff / se : meanDiff !== 0 ? Math.sign(meanDiff) * 99 : 0
  const df = n - 1
  const tCrit = T_CRIT_05[df] ?? (df >= 30 ? 2.04 : df >= 25 ? 2.06 : df > 20 ? 2.08 : 2.57)
  const significant = Math.abs(tStat) >= tCrit

  const grossGain = Number((meanDiff * input.cropPriceEurPerDt).toFixed(2))
  const netRoi = Number((grossGain - input.extraTreatmentCostEurHa).toFixed(2))

  const verdict = significant && netRoi > 0
    ? `Statistically significant gain (+${meanDiff.toFixed(2)} dt/ha, t=${tStat.toFixed(2)}, net +EUR ${netRoi}/ha): profitable to scale.`
    : significant && netRoi <= 0
      ? `Yield difference is significant (${meanDiff.toFixed(2)} dt/ha) but net ROI is EUR ${netRoi}/ha after treatment cost.`
      : `Difference (${meanDiff.toFixed(2)} dt/ha, t=${tStat.toFixed(2)}) is NOT statistically significant at p<0.05 (within soil noise).`

  return {
    trialName: input.trialName.trim().slice(0, 120),
    replications: n,
    meanControlDtHa: Number(meanControl.toFixed(2)),
    meanTreatmentDtHa: Number(meanTreat.toFixed(2)),
    meanDeltaDtHa: Number(meanDiff.toFixed(2)),
    standardErrorDtHa: Number(se.toFixed(3)),
    tStatistic: Number(tStat.toFixed(2)),
    statisticallySignificantP05: significant,
    grossRevenueGainEurHa: grossGain,
    netRoiEurHa: netRoi,
    verdict,
  }
}
