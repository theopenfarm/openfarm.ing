/**
 * FAO-29 Irrigation Water Salinity (SAR / ECw), Leaching Fraction (LF)
 * & Drip-Emitter Fouling Guard.
 */

export interface IrrigationSalinityInput {
  ecwDsPerM: number
  naMeqPerL: number
  caMeqPerL: number
  mgMeqPerL: number
  cropThresholdEceDsPerM: number
  waterPh: number
  ironMgPerL: number
  bicarbonateMeqPerL: number
  suspendedSolidsMgPerL: number
}

export interface IrrigationSalinityEvaluation {
  sar: number
  infiltrationRisk: 'none' | 'moderate' | 'severe'
  requiredLeachingFractionPct: number
  emitterFoulingRisk: 'low' | 'moderate' | 'severe'
  overallStatus: 'safe' | 'caution' | 'restricted'
  recommendations: string[]
}

export function evaluateIrrigationSalinity(input: IrrigationSalinityInput): IrrigationSalinityEvaluation {
  const numericsOk = [
    input.ecwDsPerM,
    input.naMeqPerL,
    input.caMeqPerL,
    input.mgMeqPerL,
    input.cropThresholdEceDsPerM,
    input.waterPh,
    input.ironMgPerL,
    input.bicarbonateMeqPerL,
    input.suspendedSolidsMgPerL,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    && input.cropThresholdEceDsPerM > 0
    && input.waterPh <= 14
  if (!numericsOk) {
    return {
      sar: 0,
      infiltrationRisk: 'severe',
      requiredLeachingFractionPct: 100,
      emitterFoulingRisk: 'severe',
      overallStatus: 'restricted',
      recommendations: ['Non-finite or out-of-range water-lab assay values (require ECe > 0, pH in [0, 14]): irrigation restricted pending valid lab analysis.'],
    }
  }
  const caMg = Math.max(0.05, input.caMeqPerL + input.mgMeqPerL)
  const sarRaw = input.naMeqPerL / Math.sqrt(caMg / 2)
  const sar = Number(sarRaw.toFixed(2))
  const recommendations: string[] = []

  // FAO-29 Table 1 infiltration hazard matrix (SAR vs ECw, including SAR > 20 tier)
  let infiltrationRisk: IrrigationSalinityEvaluation['infiltrationRisk'] = 'none'
  if (
    (sarRaw <= 3 && input.ecwDsPerM < 0.2)
    || (sarRaw > 3 && sarRaw <= 6 && input.ecwDsPerM < 0.3)
    || (sarRaw > 6 && sarRaw <= 12 && input.ecwDsPerM < 0.5)
    || (sarRaw > 12 && sarRaw <= 20 && input.ecwDsPerM < 1.3)
    || (sarRaw > 20 && input.ecwDsPerM < 2.9)
  ) {
    infiltrationRisk = 'severe'
    recommendations.push(`Severe soil crusting/infiltration hazard (SAR ${sar}, ECw ${input.ecwDsPerM} dS/m): apply gypsum (CaSO4) amendment.`)
  }
  else if (
    (sarRaw <= 3 && input.ecwDsPerM < 0.7)
    || (sarRaw > 3 && sarRaw <= 6 && input.ecwDsPerM < 1.2)
    || (sarRaw > 6 && sarRaw <= 12 && input.ecwDsPerM < 1.9)
    || (sarRaw > 12 && sarRaw <= 20 && input.ecwDsPerM < 2.9)
    || (sarRaw > 20 && input.ecwDsPerM < 5.0)
  ) {
    infiltrationRisk = 'moderate'
    recommendations.push(`Moderate infiltration hazard (SAR ${sar}, ECw ${input.ecwDsPerM} dS/m): monitor topsoil permeability.`)
  }

  // Rhoades / FAO-29 Leaching Requirement: LR = ECw / (5 * ECe - ECw).
  // When ECw >= 5 * ECe, water is unusable for this crop -> 100% leaching requirement (restricted).
  const rawDenom = 5 * input.cropThresholdEceDsPerM - input.ecwDsPerM
  const leachingPct = rawDenom <= 0 ? 100 : Math.min(100, (input.ecwDsPerM / rawDenom) * 100)
  const requiredLeachingFractionPct = Number(leachingPct.toFixed(1))
  if (leachingPct >= 100) {
    recommendations.push(`Water salinity ECw (${input.ecwDsPerM} dS/m) exceeds 5x crop tolerance (${input.cropThresholdEceDsPerM} dS/m): water is unsuitable without blending or desalination.`)
  }
  else if (leachingPct >= 15) {
    recommendations.push(`Schedule ${requiredLeachingFractionPct}% leaching fraction irrigation volume to prevent root-zone salt buildup.`)
  }

  // Drip emitter clogging hazard (iron, CaCO3 scaling at high pH/bicarbonate, suspended solids)
  let foulingScore = 0
  if (input.ironMgPerL >= 1.5) foulingScore += 2
  else if (input.ironMgPerL >= 0.2) foulingScore += 1
  if (input.waterPh >= 8.0 && input.bicarbonateMeqPerL >= 3.0) foulingScore += 2
  else if (input.waterPh >= 7.5 && input.bicarbonateMeqPerL >= 1.5) foulingScore += 1
  if (input.suspendedSolidsMgPerL >= 100) foulingScore += 2
  else if (input.suspendedSolidsMgPerL >= 50) foulingScore += 1

  let emitterFoulingRisk: IrrigationSalinityEvaluation['emitterFoulingRisk'] = 'low'
  if (foulingScore >= 3) {
    emitterFoulingRisk = 'severe'
    recommendations.push('Severe drip-emitter clogging risk: add 120-mesh disc filtration, iron oxidation basin, and nitric/phosphoric acid flush.')
  }
  else if (foulingScore >= 1) {
    emitterFoulingRisk = 'moderate'
    recommendations.push('Moderate drip-emitter clogging risk: schedule periodic lateral flushing and check filter differential pressure.')
  }

  const overallStatus: IrrigationSalinityEvaluation['overallStatus'] = infiltrationRisk === 'severe' || emitterFoulingRisk === 'severe' || leachingPct >= 30
    ? 'restricted'
    : (infiltrationRisk === 'moderate' || emitterFoulingRisk === 'moderate' || leachingPct >= 12 ? 'caution' : 'safe')

  return {
    sar,
    infiltrationRisk,
    requiredLeachingFractionPct,
    emitterFoulingRisk,
    overallStatus,
    recommendations,
  }
}
