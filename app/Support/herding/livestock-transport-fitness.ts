import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EU Livestock Transport Fitness & German TierSchTrV (Tierschutztransportverordnung)
 * Gate (Reg. (EC) 1/2005 Annex I Ch. I, Art. 17(2), German TierSchTrV §§ 10a, 12):
 * - Clinical fitness to travel (late gestation >= 90%, < 7d post-partum, unhealed navel)
 * - German 2023 TierSchTrV §10a 28-day minimum calf age for transport > 50 km
 * - German TierSchTrV §12 8-hour national slaughter-transport ceiling
 * - Ambient temperature thermal limits (> 30 C active ventilation/water; > 35 C halt)
 * - Transporter Type 1/2 authorisation, driver Befähigungsnachweis & journey log
 */

export interface LivestockTransportFitnessInput {
  species: 'cattle' | 'calf' | 'swine' | 'sheep_goat' | 'equine' | 'poultry'
  /** Planned journey duration in hours. */
  plannedJourneyHours: number
  /** Planned journey distance in km. */
  plannedDistanceKm: number
  isSlaughterTransport: boolean
  isCrossBorderEuJourney: boolean
  /** Youngest animal age in days (critical for German TierSchTrV §10a 28-day calf rule). */
  youngestAnimalAgeDays?: number
  /** True if any animal is >= 90% gestation, gave birth within 7 days, has unhealed navel, or cannot bear weight on all limbs. */
  anyAnimalUnfitLateGestationOrInjured: boolean
  /** Forecast peak ambient temperature along route (C). */
  ambientTempC: number
  vehicleActiveClimateControlVerified: boolean
  transporterAuthorisationValid: boolean
  driverCompetencyCertificateValid: boolean
  journeyLogApprovedIfOver8h?: boolean
}

export interface LivestockTransportFitnessVerdict {
  standard: 'EU-1-2005-DE-TierSchTrV-Transport-v1'
  clearedToLoad: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateLivestockTransportFitness(input: LivestockTransportFitnessInput): LivestockTransportFitnessVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Regulation (EC) 1/2005 Annex I Ch. I (Fitness for Transport) & Art. 17(2) (Driver Certificate of Competence)',
    'German TierSchTrV §10a (28-Day Minimum Calf Transport Age Over 50 km)',
    'German TierSchTrV §12 (8-Hour National Slaughter-Transport Maximum)',
  ]

  if (input.anyAnimalUnfitLateGestationOrInjured) {
    violations.push('Reg. (EC) 1/2005 Annex I Ch. I: animals that cannot bear weight on all limbs, are >= 90% gestation, gave birth < 7 days ago, or have an unhealed navel are legally unfit for transport.')
  }

  if (input.species === 'calf' && input.youngestAnimalAgeDays !== undefined) {
    if (input.youngestAnimalAgeDays < 14) {
      violations.push(`Reg. (EC) 1/2005 Annex I Ch. I: calves under 14 days (${input.youngestAnimalAgeDays} d) are unfit for transport (except < 50 km intra-farm with healed navel).`)
    }
    else if (input.youngestAnimalAgeDays < 28 && input.plannedDistanceKm > 50) {
      violations.push(`German TierSchTrV §10a: calves under 28 days (${input.youngestAnimalAgeDays} d) may not be transported beyond 50 km in Germany.`)
    }
  }

  if (input.isSlaughterTransport && !input.isCrossBorderEuJourney && input.plannedJourneyHours > 8) {
    violations.push(`German TierSchTrV §12: domestic transport of livestock to slaughter may not exceed 8 hours (planned: ${input.plannedJourneyHours} h).`)
  }

  if (input.ambientTempC > 35 && !input.vehicleActiveClimateControlVerified) {
    violations.push(`Reg. (EC) 1/2005 Annex I Ch. VI: ambient temperature (${input.ambientTempC} C > 35 C) prohibits livestock loading without verified active climate-controlled transport.`)
  }
  else if (input.ambientTempC > 30 && !input.vehicleActiveClimateControlVerified) {
    violations.push(`Reg. (EC) 1/2005 Annex I Ch. VI: above 30 C (${input.ambientTempC} C) livestock transport requires verified mechanical ventilation keeping interior within 5 to 30 C (+/- 5 C) and continuous water.`)
  }
  else if (input.ambientTempC >= 27) {
    warnings.push(`Elevated transport temperature (${input.ambientTempC} C): reduce stocking density by >= 15% and schedule departure at night or dawn.`)
  }

  if (input.plannedDistanceKm > 65) {
    if (!input.transporterAuthorisationValid)
      violations.push('Reg. (EC) 1/2005 Art. 10/11: valid Type 1 (<= 8 h) or Type 2 (> 8 h) transporter authorisation is required for journeys > 65 km.')
    if (!input.driverCompetencyCertificateValid)
      violations.push('Reg. (EC) 1/2005 Art. 17(2): driver and attendant must hold a valid Certificate of Competence (Befähigungsnachweis).')
  }

  if (input.plannedJourneyHours > 8 && input.isCrossBorderEuJourney && input.journeyLogApprovedIfOver8h !== true) {
    violations.push('Reg. (EC) 1/2005 Annex II: cross-border journeys > 8 hours require a TRACES-approved journey log (Fahrtenbuch) and Type 2 vehicle with GPS & temperature telemetry.')
  }

  const core = {
    standard: 'EU-1-2005-DE-TierSchTrV-Transport-v1' as const,
    species: input.species,
    clearedToLoad: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
