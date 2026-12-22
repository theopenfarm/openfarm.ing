/**
 * Swine Barn Welfare (EU Directive 2008/120/EC & German TierSchNutztV),
 * Tail-Biting Risk & ASF Biosecurity Lock Guard (German SchwHaltHygV).
 */

import { isBelow, roundDown } from '../limits'

export interface SwineWelfareInput {
  pigCount: number
  avgLiveWeightKg: number
  usablePenAreaM2: number
  nh3Ppm: number
  co2Ppm: number
  h2sPpm: number
  organicEnrichmentProvided: boolean
  strawOrRootingAccess: boolean
  schwarzWeissLockVerified: boolean
  visitorHoursSinceLastPigContact: number
}

export interface SwineWelfareEvaluation {
  compliant: boolean
  areaPerPigM2: number
  minLegalAreaPerPigM2: number
  haltungsformTier: 1 | 2 | 3 | 4
  tailBitingRisk: 'low' | 'moderate' | 'high'
  asfBiosecurityCompliant: boolean
  violations: string[]
  advisories: string[]
}

function legalMinAreaM2(weightKg: number): number {
  if (weightKg <= 30) return 0.35
  if (weightKg <= 50) return 0.5
  if (weightKg <= 85) return 0.75
  if (weightKg <= 110) return 0.75
  return 1.0
}

export function evaluateSwineWelfare(input: SwineWelfareInput): SwineWelfareEvaluation {
  const numericsOk = [
    input.pigCount,
    input.avgLiveWeightKg,
    input.usablePenAreaM2,
    input.nh3Ppm,
    input.co2Ppm,
    input.h2sPpm,
    input.visitorHoursSinceLastPigContact,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    && input.pigCount > 0
    && input.avgLiveWeightKg > 0
    && input.usablePenAreaM2 > 0

  if (!numericsOk) {
    return {
      compliant: false,
      areaPerPigM2: 0,
      minLegalAreaPerPigM2: 1.0,
      haltungsformTier: 1,
      tailBitingRisk: 'high',
      asfBiosecurityCompliant: false,
      violations: ['Fail-closed TierSchNutztV/SchwHaltHygV block: non-finite or non-positive swine barn welfare parameters.'],
      advisories: [],
    }
  }
  const pigs = Math.max(1, Math.floor(input.pigCount))
  const rawAreaPerPigM2 = input.usablePenAreaM2 / pigs
  const areaPerPigM2 = roundDown(rawAreaPerPigM2, 2)
  const minLegalAreaPerPigM2 = legalMinAreaM2(input.avgLiveWeightKg)
  const violations: string[] = []
  const advisories: string[] = []

  if (isBelow(rawAreaPerPigM2, minLegalAreaPerPigM2)) {
    violations.push(`Pen space (${areaPerPigM2} m^2/pig) below German TierSchNutztV minimum (${minLegalAreaPerPigM2} m^2/pig for ${input.avgLiveWeightKg} kg).`)
  }
  if (input.nh3Ppm > 20) violations.push(`Barn NH3 (${input.nh3Ppm} ppm) exceeds 20 ppm TierSchNutztV cap.`)
  if (input.co2Ppm > 3000) violations.push(`Barn CO2 (${input.co2Ppm} ppm) exceeds 3000 ppm ventilation ceiling.`)
  if (input.h2sPpm > 5) violations.push(`Barn H2S (${input.h2sPpm} ppm) exceeds 5 ppm acute toxicity limit (check slurry channels).`)

  if (!input.organicEnrichmentProvided) {
    violations.push('Organic manipulable enrichment material missing (EU Dir. 2008/120/EC mandatory).')
  }

  let tailBitingRisk: SwineWelfareEvaluation['tailBitingRisk'] = 'low'
  if (!input.organicEnrichmentProvided || input.nh3Ppm > 20 || isBelow(rawAreaPerPigM2, minLegalAreaPerPigM2)) {
    tailBitingRisk = 'high'
    advisories.push('Elevated tail-biting stress risk: add fresh straw/alfalfa racks and boost pen ventilation immediately.')
  }
  else if (!input.strawOrRootingAccess || input.nh3Ppm >= 14) {
    tailBitingRisk = 'moderate'
  }

  // German SchwHaltHygV ASF biosecurity: Schwarz-Weiss hygiene lock + 48h downtime after external pig contact
  const asfBiosecurityCompliant = input.schwarzWeissLockVerified && input.visitorHoursSinceLastPigContact >= 48
  if (!asfBiosecurityCompliant) {
    violations.push('SchwHaltHygV ASF hygiene breach: enforce Schwarz-Weiss lock shower/boot change and 48 h external pig-contact downtime.')
  }

  let haltungsformTier: SwineWelfareEvaluation['haltungsformTier'] = 1
  if (violations.length === 0) {
    if (!isBelow(rawAreaPerPigM2, minLegalAreaPerPigM2 * 2) && input.strawOrRootingAccess) haltungsformTier = 4
    else if (!isBelow(rawAreaPerPigM2, minLegalAreaPerPigM2 * 1.4) && input.strawOrRootingAccess) haltungsformTier = 3
    else if (!isBelow(rawAreaPerPigM2, minLegalAreaPerPigM2 * 1.1) && input.organicEnrichmentProvided) haltungsformTier = 2
  }

  return {
    compliant: violations.length === 0,
    areaPerPigM2,
    minLegalAreaPerPigM2,
    haltungsformTier,
    tailBitingRisk,
    asfBiosecurityCompliant,
    violations,
    advisories,
  }
}
