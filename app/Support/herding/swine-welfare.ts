/**
 * Swine Barn Welfare (EU Directive 2008/120/EC & German TierSchNutztV),
 * Tail-Biting Risk & ASF Biosecurity Lock Guard (German SchwHaltHygV).
 */

import { isBelow, roundDown } from '../limits'

/** What the pigs have beyond a closed barn: an outdoor climate inside it, or a run they can always go out to. */
export const PIG_OUTDOOR_ACCESS = ['none', 'outdoor_climate', 'run'] as const

export interface SwineWelfareInput {
  pigCount: number
  avgLiveWeightKg: number
  /** Floor inside the barn, without the run. */
  usablePenAreaM2: number
  nh3Ppm: number
  co2Ppm: number
  h2sPpm: number
  organicEnrichmentProvided: boolean
  strawOrRootingAccess: boolean
  schwarzWeissLockVerified: boolean
  visitorHoursSinceLastPigContact: number
  /** Left out, the pigs count as having none. */
  outdoorAccess?: typeof PIG_OUTDOOR_ACCESS[number]
  runAreaM2?: number
  /** Certified under Reg. (EU) 2018/848 Art. 35. */
  organicCertified?: boolean
}

export interface SwineWelfareEvaluation {
  compliant: boolean
  areaPerPigM2: number
  minLegalAreaPerPigM2: number
  /**
   * The highest form of TierHaltKennzG § 4 the figures allow: 1 Stall, 2 Stall+Platz, 3 Frischluftstall,
   * 4 Auslauf/Weide, 5 Bio. `null` up to 30 kg, which the label does not cover, and while a violation is open.
   */
  haltungsformTier: 1 | 2 | 3 | 4 | 5 | null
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

/** TierHaltKennzG Anlage 4: m^2 for each pig over 30 kg, by form, up to 50 kg, up to the middle weight, and above it. */
const LABEL_AREA_M2 = {
  stallPlatz: { middleKg: 110, area: [0.563, 0.844, 1.125] },
  outdoorClimate: { middleKg: 120, area: [0.7, 1.3, 1.5] },
  freshAirWithRun: { middleKg: 120, area: [0.7, 1.1, 1.4] },
  runPasture: { middleKg: 120, area: [0.5, 1.0, 1.5] },
  run: { middleKg: 120, area: [0.25, 0.5, 0.8] },
} as const

function housingForm(input: SwineWelfareInput, areaPerPig: number, runPerPig: number): 1 | 2 | 3 | 4 | 5 {
  const meets = (areaM2: number, form: keyof typeof LABEL_AREA_M2) => {
    const { middleKg, area } = LABEL_AREA_M2[form]
    const kg = input.avgLiveWeightKg
    return !isBelow(areaM2, area[kg <= 50 ? 0 : kg <= middleKg ? 1 : 2])
  }
  if (input.organicCertified === true)
    return 5
  if (input.outdoorAccess === 'run' && input.strawOrRootingAccess && meets(areaPerPig, 'runPasture') && meets(runPerPig, 'run'))
    return 4
  if ((input.outdoorAccess === 'run' && meets(areaPerPig, 'freshAirWithRun')) || (input.outdoorAccess === 'outdoor_climate' && meets(areaPerPig, 'outdoorClimate')))
    return 3
  return input.strawOrRootingAccess && meets(areaPerPig, 'stallPlatz') ? 2 : 1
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
    && (input.runAreaM2 === undefined || (Number.isFinite(input.runAreaM2) && input.runAreaM2 >= 0))

  if (!numericsOk) {
    return {
      compliant: false,
      areaPerPigM2: 0,
      minLegalAreaPerPigM2: 1.0,
      haltungsformTier: null,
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

  let haltungsformTier: SwineWelfareEvaluation['haltungsformTier'] = null
  if (violations.length === 0 && input.avgLiveWeightKg > 30) {
    haltungsformTier = housingForm(input, rawAreaPerPigM2, (input.runAreaM2 ?? 0) / pigs)
    if (haltungsformTier > 1 && haltungsformTier < 5)
      advisories.push('The housing form is judged on floor area, roughage and outdoor access. Check the lying area and, for Stall+Platz, the three structural elements of TierHaltKennzG Anlage 4 yourself.')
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
