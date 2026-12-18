/**
 * Silage & Haylage Fermentation Quality, Clostridia / Butyric-Acid,
 * Listeria & Aerobic-Stability Audit.
 */

export interface SilageFermentationInput {
  clampOrLotId: string
  forageType: 'grass_silage' | 'maize_silage' | 'baled_haylage'
  dryMatterPct: number
  ph: number
  nh3NPercentOfTotalN: number
  butyricAcidGPerKgDm: number
  lacticToAceticRatio: number
  yeastLog10CfuPerG: number
  clampFaceTempDeltaC: number
}

export interface SilageFermentationResult {
  clampOrLotId: string
  qualityGrade: 'excellent' | 'good' | 'marginal' | 'spoiled_reject'
  clostridiaRisk: boolean
  listeriaRisk: boolean
  aerobicHeatingActive: boolean
  feedOutSafe: boolean
  findings: string[]
  recommendations: string[]
}

export function evaluateSilageFermentation(input: SilageFermentationInput): SilageFermentationResult {
  const findings: string[] = []
  const recommendations: string[] = []

  // Target pH scales with dry matter (higher DM tolerates slightly higher pH)
  const maxSafePh = input.forageType === 'maize_silage' ? 4.2 : input.dryMatterPct >= 40 ? 4.8 : 4.4
  const clostridiaRisk = input.butyricAcidGPerKgDm >= 3.0 || input.nh3NPercentOfTotalN >= 10.0
  const listeriaRisk = input.ph > 5.2 && (input.forageType === 'baled_haylage' || input.dryMatterPct >= 35)
  const aerobicHeatingActive = input.yeastLog10CfuPerG >= 5.0 || input.clampFaceTempDeltaC >= 6.0

  if (clostridiaRisk) {
    findings.push(`Clostridial fermentation detected (butyric acid ${input.butyricAcidGPerKgDm} g/kg DM, NH3-N ${input.nh3NPercentOfTotalN}%).`)
    recommendations.push('Exclude spoiled layers from dairy/cheese-milk rations (butyric spores cause late-blowing cheese defects) and verify wilting/compaction.')
  }
  if (listeriaRisk) {
    findings.push(`High pH (${input.ph} > 5.2) in ${input.forageType} elevates Listeria monocytogenes encephalitis risk for sheep and youngstock.`)
    recommendations.push('Do not feed suspect high-pH bales to sheep or pregnant ruminants; inspect bale wrap for punctures.')
  }
  if (aerobicHeatingActive) {
    findings.push(`Aerobic instability detected (yeast 10^${input.yeastLog10CfuPerG} CFU/g, face heating +${input.clampFaceTempDeltaC} C).`)
    recommendations.push('Increase clamp feed-out progression rate to >= 2.0 m/week in summer and keep face clean-cut.')
  }
  if (input.ph > maxSafePh && !listeriaRisk) {
    findings.push(`Silage pH ${input.ph} exceeds target ceiling ${maxSafePh} for ${input.forageType}.`)
  }
  if (input.lacticToAceticRatio < 1.5) {
    findings.push(`Low lactic-to-acetic acid ratio (${input.lacticToAceticRatio}) may depress voluntary dry-matter intake.`)
  }

  let qualityGrade: SilageFermentationResult['qualityGrade'] = 'excellent'
  if (listeriaRisk || input.butyricAcidGPerKgDm >= 10 || input.yeastLog10CfuPerG >= 7.0) {
    qualityGrade = 'spoiled_reject'
  }
  else if (clostridiaRisk || aerobicHeatingActive) {
    qualityGrade = 'marginal'
  }
  else if (findings.length > 0) {
    qualityGrade = 'good'
  }

  if (findings.length === 0) {
    findings.push(`Fermentation profile clean (pH ${input.ph}, butyric ${input.butyricAcidGPerKgDm} g/kg DM, NH3-N ${input.nh3NPercentOfTotalN}%).`)
  }

  return {
    clampOrLotId: input.clampOrLotId,
    qualityGrade,
    clostridiaRisk,
    listeriaRisk,
    aerobicHeatingActive,
    feedOutSafe: qualityGrade !== 'spoiled_reject',
    findings,
    recommendations,
  }
}
