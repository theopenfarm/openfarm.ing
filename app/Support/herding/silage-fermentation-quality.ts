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

const VALID_FORAGE_TYPES = new Set<SilageFermentationInput['forageType']>(['grass_silage', 'maize_silage', 'baled_haylage'])

export function evaluateSilageFermentation(input: SilageFermentationInput): SilageFermentationResult {
  const findings: string[] = []
  const recommendations: string[] = []
  const clampOrLotId = String(input.clampOrLotId ?? 'lot').trim().slice(0, 80)

  const invalid = !VALID_FORAGE_TYPES.has(input.forageType)
    || !Number.isFinite(input.dryMatterPct) || input.dryMatterPct <= 0 || input.dryMatterPct > 100
    || !Number.isFinite(input.ph) || input.ph <= 0 || input.ph > 14
    || !Number.isFinite(input.nh3NPercentOfTotalN) || input.nh3NPercentOfTotalN < 0
    || !Number.isFinite(input.butyricAcidGPerKgDm) || input.butyricAcidGPerKgDm < 0
    || !Number.isFinite(input.lacticToAceticRatio) || input.lacticToAceticRatio < 0
    || !Number.isFinite(input.yeastLog10CfuPerG) || input.yeastLog10CfuPerG < 0
    || !Number.isFinite(input.clampFaceTempDeltaC)

  if (invalid) {
    return {
      clampOrLotId,
      qualityGrade: 'spoiled_reject',
      clostridiaRisk: true,
      listeriaRisk: true,
      aerobicHeatingActive: true,
      feedOutSafe: false,
      findings: ['Non-finite, unrecognized forageType, or out-of-range silage lab telemetry; feed-out blocked fail-closed.'],
      recommendations: ['Re-sample silage lot and verify forageType, pH, DM%, butyric acid, and clamp temperature before feeding.'],
    }
  }

  // Target pH scales with dry matter (higher DM tolerates slightly higher pH)
  const maxSafePh = input.forageType === 'maize_silage' ? 4.2 : input.dryMatterPct >= 40 ? 4.8 : 4.4
  const clostridiaRisk = input.butyricAcidGPerKgDm >= 3.0 || input.nh3NPercentOfTotalN >= 10.0
  // Listeria monocytogenes proliferates whenever silage pH > 5.0 (grass or maize silage regardless of DM%) or > 5.2 in baled haylage
  const listeriaRisk = input.forageType === 'baled_haylage' ? input.ph > 5.2 : input.ph > 5.0
  const severeClampHeating = input.clampFaceTempDeltaC >= 15.0
  const aerobicHeatingActive = input.yeastLog10CfuPerG >= 5.0 || input.clampFaceTempDeltaC >= 6.0

  if (clostridiaRisk) {
    findings.push(`Clostridial fermentation detected (butyric acid ${input.butyricAcidGPerKgDm} g/kg DM, NH3-N ${input.nh3NPercentOfTotalN}%).`)
    recommendations.push('Exclude spoiled layers from dairy/cheese-milk rations (butyric spores cause late-blowing cheese defects) and verify wilting/compaction.')
  }
  if (listeriaRisk) {
    findings.push(`High pH (${input.ph}) in ${input.forageType} (${input.dryMatterPct}% DM) elevates Listeria monocytogenes encephalitis risk for sheep and youngstock.`)
    recommendations.push('Do not feed suspect high-pH silage/bales to sheep or pregnant ruminants; inspect clamp sealing and bale wrap.')
  }
  if (severeClampHeating) {
    findings.push(`Severe aerobic spoilage heating (+${input.clampFaceTempDeltaC} C >= +15 C) renders clamp face unsafe for feed-out (mycotoxin / yeast load).`)
    recommendations.push('Discard heated surface layer immediately before mixing TMR.')
  }
  else if (aerobicHeatingActive) {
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
  if (listeriaRisk || severeClampHeating || input.butyricAcidGPerKgDm >= 10 || input.yeastLog10CfuPerG >= 7.0) {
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
