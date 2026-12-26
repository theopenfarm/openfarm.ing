import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { journeyBlocks } from './livestock-transport'

/**
 * EU livestock transport fitness and paperwork gate, Reg. (EC) 1/2005 with the
 * German TierSchTrV:
 * - clinical fitness to travel (late gestation >= 90%, < 7 days after birth, unhealed navel)
 * - age, journey time, heat, cold and the way to slaughter, by the same rules as
 *   the floor-area gate (`livestock-transport.ts`; TierSchTrV sec. 10 read at
 *   gesetze-im-internet.de/tierschtrv_2009/__10.html on 2026-12-26)
 * - transporter authorisation, driver Befähigungsnachweis and journey log
 */

export interface LivestockTransportFitnessInput {
  species: 'cattle' | 'calf' | 'swine' | 'sheep_goat' | 'equine' | 'poultry'
  /** Planned journey duration in hours. */
  plannedJourneyHours: number
  /** Planned journey distance in km. */
  plannedDistanceKm: number
  isSlaughterTransport: boolean
  isCrossBorderEuJourney: boolean
  /** Age of the youngest animal in days. Required for every species but poultry: calves under 28 days may not travel within Germany. */
  youngestAnimalAgeDays?: number
  /** True if any animal is >= 90% gestation, gave birth within 7 days, has unhealed navel, or cannot bear weight on all limbs. */
  anyAnimalUnfitLateGestationOrInjured: boolean
  /** Forecast peak ambient temperature along route (C). */
  ambientTempC: number
  vehicleActiveClimateControlVerified: boolean
  transporterAuthorisationValid: boolean
  driverCompetencyCertificateValid: boolean
  journeyLogApprovedIfOver8h?: boolean
  /** The young travel with their mothers. */
  withMother?: boolean
  /** A farmer's own animals in the farmer's own vehicle, less than 50 km from the holding (Reg. 1/2005 Art. 1(2)). */
  ownAnimalsWithin50Km?: boolean
  /** Over 8 hours: the vehicle is approved for long journeys (Art. 18(2)). */
  type2ApprovedVehicle?: boolean
  /** Over 8 hours: the haulier is authorised for long journeys (Art. 11(3)). */
  longJourneyAuthorisation?: boolean
  /** Over 8 hours, cattle, sheep, goats and pigs: still on a milk diet. */
  unweaned?: boolean
  /** Over 8 hours, pigs: they can drink the whole way. */
  continuousWater?: boolean
  /** Over 8 hours, pigs. */
  averageLiveweightKg?: number
}

/** The species names of the floor-area gate. */
const JOURNEY_SPECIES = { cattle: 'cattle', calf: 'cattle', swine: 'pigs', sheep_goat: 'sheep', equine: 'horses', poultry: 'poultry' } as const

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
    'German TierSchTrV §10(4) (28-Day Minimum Calf Transport Age Within Germany)',
    'German TierSchTrV §10(1) (8-Hour National Slaughter-Transport Maximum, 4.5 Hours Above 30 C)',
  ]

  if (input.anyAnimalUnfitLateGestationOrInjured) {
    violations.push('Reg. (EC) 1/2005 Annex I Ch. I: animals that cannot bear weight on all limbs, are >= 90% gestation, gave birth < 7 days ago, or have an unhealed navel are legally unfit for transport.')
  }

  const species = JOURNEY_SPECIES[input.species]
  if (species !== 'poultry')
    requireFacts('the youngest animal may be too young to travel', { youngestAnimalAgeDays: input.youngestAnimalAgeDays })
  if (species !== 'poultry' && input.plannedJourneyHours > 8) {
    requireFacts('the journey is longer than 8 hours', {
      type2ApprovedVehicle: input.type2ApprovedVehicle,
      longJourneyAuthorisation: input.longJourneyAuthorisation,
      ...(species !== 'horses' && { unweaned: input.unweaned }),
      ...(species === 'pigs' && { continuousWater: input.continuousWater, averageLiveweightKg: input.averageLiveweightKg }),
    })
    if (!input.longJourneyAuthorisation)
      violations.push('Reg. (EC) 1/2005 Art. 11(3): a journey longer than 8 hours needs a haulier authorised for long journeys (Type 2).')
  }
  violations.push(...journeyBlocks({
    species,
    averageLiveweightKg: input.averageLiveweightKg,
    plannedJourneyHours: input.plannedJourneyHours,
    ambientTempC: input.ambientTempC,
    // Up to 8 hours the vehicle needs no long-journey approval, only its ventilation counts, for the heat and the cold.
    type2VentilatedVehicle: input.vehicleActiveClimateControlVerified && (input.plannedJourneyHours <= 8 || input.type2ApprovedVehicle === true),
    unweaned: input.unweaned,
    youngestAgeDays: input.youngestAnimalAgeDays,
    withMother: input.withMother,
    distanceKm: input.plannedDistanceKm,
    purpose: input.isSlaughterTransport ? 'slaughter' : 'other',
    crossBorder: input.isCrossBorderEuJourney,
    ownAnimalsWithin50Km: input.ownAnimalsWithin50Km === true && input.plannedDistanceKm < 50,
    continuousWater: input.continuousWater,
    longJourneyAuthorisation: input.longJourneyAuthorisation,
  }))
  if (input.ambientTempC >= 27 && input.ambientTempC <= 30)
    warnings.push(`Elevated transport temperature (${input.ambientTempC} C): reduce stocking density by >= 15% and schedule departure at night or dawn.`)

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
