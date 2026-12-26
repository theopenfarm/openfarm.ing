/**
 * Livestock Transport Welfare Gate (EU Council Regulation (EC) No 1/2005).
 *
 * Checks minimum floor area (m^2/head), the journey time for the species, age and
 * purpose, whether the animals are old enough, and the ambient heat ban (> 30 C).
 *
 * Journey times are Annex I Ch. V 1.2 and 1.4, ages Ch. I 2(e) and Ch. VI 1.9.
 * Journeys within Germany add TierSchTrV § 10: calves under 28 days stay at home,
 * the way to slaughter is 8 hours at most, or 4.5 when it is over 30 C, and pigs
 * need the floor of Anlage 2 Nr. 4.3 (§ 9(2)) instead of 235 kg/m^2.
 */

import { isBelow, roundDown, roundUp } from '../limits'

export const TRANSPORT_SPECIES = ['cattle', 'pigs', 'sheep', 'horses'] as const

export const TRANSPORT_PURPOSES = ['slaughter', 'other'] as const

export interface LivestockTransportInput {
  species: typeof TRANSPORT_SPECIES[number]
  headCount: number
  averageLiveweightKg: number
  trailerFloorAreaM2: number
  plannedJourneyHours: number
  ambientTempC: number
  type2VentilatedVehicle?: boolean
  fitToTravelVetChecked?: boolean
  /** Unshorn or heavily pregnant ewes need more floor (EU Reg. 1/2005), and so do sheep nobody said this about. */
  unshornOrPregnant?: boolean
  /** Still on a milk diet. Young stock nobody said this about counts as unweaned. */
  unweaned?: boolean
  /** Age of the youngest animal on board. Needed when the average weight is that of young stock. */
  youngestAgeDays?: number
  /** The young travel with their mothers. */
  withMother?: boolean
  distanceKm?: number
  /** Left out, the stricter rules for slaughter apply. */
  purpose?: typeof TRANSPORT_PURPOSES[number]
  /** The journey leaves Germany, so TierSchTrV § 10 does not apply. */
  crossBorder?: boolean
  /** A farmer's own animals in the farmer's own vehicle, less than 50 km from the holding (Reg. 1/2005 Art. 1(2)). */
  ownAnimalsWithin50Km?: boolean
  /** Pigs can drink during the whole journey. */
  continuousWater?: boolean
  /** The haulier holds the authorisation for long journeys (Reg. 1/2005 Art. 11(3)). */
  longJourneyAuthorisation?: boolean
}

/**
 * What decides whether a journey may be made at all, whatever the floor. The
 * floor-area gate and the fitness gate (`livestock-transport-fitness.ts`) both
 * ask `journeyBlocks`, so they cannot disagree about the same load.
 */
export interface JourneyInput extends Pick<LivestockTransportInput,
  'plannedJourneyHours' | 'ambientTempC' | 'type2VentilatedVehicle' | 'unweaned' | 'youngestAgeDays' | 'withMother' | 'distanceKm'
  | 'purpose' | 'crossBorder' | 'ownAnimalsWithin50Km' | 'continuousWater' | 'longJourneyAuthorisation'> {
  species: LivestockTransportInput['species'] | 'poultry'
  /** Not known to the fitness gate, which asks for the age instead. */
  averageLiveweightKg?: number
}

export interface LivestockTransportVerdict {
  cleared: boolean
  requiredFloorAreaM2: number
  actualAreaPerHeadM2: number
  minAreaPerHeadM2: number
  blocks: string[]
  advisory: string
}

/** TierSchTrV Anlage 2 Nr. 4.3: m^2 for each pig weighing up to so many kg. */
const PIG_FLOOR_DE: readonly (readonly [upToKg: number, areaM2: number])[] = [
  [6, 0.07], [10, 0.11], [15, 0.12], [20, 0.14], [25, 0.18], [30, 0.21], [35, 0.23], [40, 0.26], [45, 0.28],
  [50, 0.3], [60, 0.35], [70, 0.37], [80, 0.4], [90, 0.43], [100, 0.45], [110, 0.5], [120, 0.55], [Infinity, 0.7],
]

function minSpaceM2PerHead(
  species: LivestockTransportInput['species'],
  weightKg: number,
  unshornOrPregnant: boolean,
  crossBorder: boolean,
): number {
  if (species === 'cattle') {
    // EU Reg. 1/2005 Annex I Ch. VII: very heavy cattle > 700 kg require > 1.60 m^2/head
    if (weightKg > 700)
      return 1.6 + ((weightKg - 700) / 100) * 0.25 + 0.2
    if (weightKg >= 550) return 1.6
    if (weightKg >= 325) return 1.3
    // Calves of about 200, 110 and 50 kg.
    return weightKg >= 200 ? 0.95 : weightKg >= 110 ? 0.7 : 0.4
  }
  if (species === 'pigs')
    return crossBorder ? weightKg / 235 : PIG_FLOOR_DE.find(([upToKg]) => weightKg <= upToKg)![1]
  if (species === 'horses')
    return 1.75
  // sheep (shorn vs unshorn / heavily pregnant ewes per EU Reg. 1/2005 Annex I Ch. VII)
  if (unshornOrPregnant)
    return weightKg >= 55 ? 0.5 : 0.4
  return weightKg >= 55 ? 0.35 : 0.25
}

/** Up to this average weight a load is young stock, which has rules of its own. */
const YOUNG_STOCK_KG = { cattle: 110, pigs: 15, sheep: 15, horses: 200 } as const
const UNWEANED_UP_TO_KG = { cattle: 200, pigs: 15, sheep: 25, horses: 250 } as const
/** Younger than this, animals may only travel less than 100 km (Annex I Ch. I 2(e)). */
const MIN_AGE_DAYS_100_KM = { cattle: 10, pigs: 21, sheep: 7, horses: 0 } as const

/** Hours until the journey must end or stop for the rest the species is owed. */
function maxJourneyHours(input: JourneyInput): { hours: number, rule: string } {
  if (input.species === 'poultry')
    return { hours: 12, rule: 'Annex I Ch. V 2.1: poultry needs food and water on a journey of 12 h or more, which is not checked here' }
  if (!input.type2VentilatedVehicle)
    return { hours: 8, rule: 'Annex I Ch. V 1.2: 8 h unless the vehicle is approved for long journeys' }
  if (input.species === 'horses')
    return { hours: 8, rule: 'Annex I Ch. V 1.4(c): water, and feed if needed, every 8 h' }
  if (input.unweaned ?? (input.averageLiveweightKg === undefined || input.averageLiveweightKg <= UNWEANED_UP_TO_KG[input.species]))
    return { hours: 9, rule: 'Annex I Ch. V 1.4(a): unweaned animals rest at least 1 h after 9 h' }
  if (input.species === 'pigs') {
    return input.continuousWater === true
      ? { hours: 24, rule: 'Annex I Ch. V 1.4(b): pigs travel 24 h at most' }
      : { hours: 8, rule: 'Annex I Ch. V 1.4(b): pigs travel longer only with water at all times' }
  }
  return { hours: 14, rule: 'Annex I Ch. V 1.4(d): rest at least 1 h after 14 h' }
}

function ageBlocks(input: JourneyInput): string[] {
  if (input.species === 'poultry')
    return []
  const age = input.youngestAgeDays
  if (age === undefined) {
    return input.averageLiveweightKg === undefined || input.averageLiveweightKg <= YOUNG_STOCK_KG[input.species]
      ? ['State the age of the youngest animal: at this weight it may be too young to travel.']
      : []
  }
  const blocks: string[] = []
  if (input.species === 'cattle' && age < 28 && !input.crossBorder && !input.ownAnimalsWithin50Km)
    blocks.push(`TierSchTrV § 10(4): calves under 28 days may not be transported within Germany (youngest: ${age} days).`)
  const minAge = MIN_AGE_DAYS_100_KM[input.species]
  const under100Km = input.ownAnimalsWithin50Km === true || (input.distanceKm !== undefined && input.distanceKm < 100)
  if (age < minAge && !under100Km)
    blocks.push(`EU Reg. 1/2005 Annex I Ch. I 2(e): under ${minAge} days old they may only travel less than 100 km.`)
  if (input.plannedJourneyHours > 8 && input.withMother !== true) {
    if (input.species === 'cattle' && age <= 14)
      blocks.push('EU Reg. 1/2005 Annex I Ch. VI 1.9: calves must be over 14 days old for a journey longer than 8 h.')
    if (input.species === 'horses' && age <= 122)
      blocks.push('EU Reg. 1/2005 Annex I Ch. VI 1.9: foals must be over four months old for a journey longer than 8 h.')
  }
  return blocks
}

function slaughterBlocks(input: JourneyInput): string[] {
  if (input.purpose === 'other' || input.crossBorder)
    return []
  const unless = input.purpose === undefined ? ' Say so if they are not going to slaughter.' : ''
  if (input.ambientTempC > 30 && input.plannedJourneyHours > 4.5)
    return [`TierSchTrV § 10(1): above 30 C the way to slaughter may take 4.5 h at most.${unless}`]
  if (input.plannedJourneyHours > 8 && !(input.type2VentilatedVehicle && input.longJourneyAuthorisation === true))
    return [`TierSchTrV § 10(1) and (2): the way to slaughter may take 8 h at most without a vehicle and a haulier authorised for long journeys.${unless}`]
  return []
}

/** Heat, cold, journey time, age and the way to slaughter. */
export function journeyBlocks(input: JourneyInput): string[] {
  const blocks: string[] = []
  if (input.ambientTempC > 30 && !input.type2VentilatedVehicle)
    blocks.push(`Heat transport ban: ambient ${input.ambientTempC} C exceeds 30 C ceiling without active Type-2 temperature-controlled ventilation.`)
  else if (input.ambientTempC > 35)
    blocks.push(`Extreme heat (${input.ambientTempC} C > 35 C): postpone livestock transport to cool pre-dawn hours.`)

  if (input.ambientTempC < -5)
    blocks.push(`Extreme cold (${input.ambientTempC} C < -5 C): postpone livestock transport per EU Reg. 1/2005 Annex I thermal safety floor.`)
  else if (input.ambientTempC < 0 && !input.type2VentilatedVehicle)
    blocks.push(`Cold transport ban: ambient ${input.ambientTempC} C is below 0 C without insulated Type-2 climate-controlled transport.`)

  const limit = maxJourneyHours(input)
  if (input.plannedJourneyHours > limit.hours)
    blocks.push(`Planned journey (${input.plannedJourneyHours}h) exceeds the ${limit.hours}h limit for these ${input.species} (EU Reg. 1/2005 ${limit.rule}).`)
  // Pigs of 10 kg or less may not go on a long journey without the sow, whatever their age.
  if (input.species === 'pigs' && (input.averageLiveweightKg ?? 0) <= 10 && input.plannedJourneyHours > 8 && input.withMother !== true)
    blocks.push('EU Reg. 1/2005 Annex I Ch. VI 1.9: pigs must weigh more than 10 kg for a journey longer than 8 h.')
  return [...blocks, ...ageBlocks(input), ...slaughterBlocks(input)]
}

export function evaluateLivestockTransport(input: LivestockTransportInput): LivestockTransportVerdict {
  const validSpecies = TRANSPORT_SPECIES.includes(input.species)
  const numericsOk = [
    input.headCount,
    input.averageLiveweightKg,
    input.trailerFloorAreaM2,
    input.plannedJourneyHours,
    input.ambientTempC,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.headCount > 0
    && input.averageLiveweightKg > 0
    && input.trailerFloorAreaM2 > 0
    && input.plannedJourneyHours >= 0
    && [input.youngestAgeDays, input.distanceKm].every(v => v === undefined || (Number.isFinite(v) && v >= 0))

  if (!validSpecies || !numericsOk) {
    return {
      cleared: false,
      requiredFloorAreaM2: 0,
      actualAreaPerHeadM2: 0,
      minAreaPerHeadM2: 1.75,
      blocks: ['Fail-closed EU Reg. 1/2005 transport block: unknown species or invalid/non-finite load, duration, or temperature parameters.'],
      advisory: 'Do not load livestock until EU Reg. 1/2005 parameters are verified.',
    }
  }
  const head = Math.ceil(input.headCount)
  const area = input.trailerFloorAreaM2
  const rawMinPerHead = minSpaceM2PerHead(input.species, input.averageLiveweightKg, input.unshornOrPregnant !== false, input.crossBorder === true)
  const rawRequiredArea = head * rawMinPerHead
  const minPerHead = roundUp(rawMinPerHead, 2)
  const requiredFloorAreaM2 = roundUp(rawRequiredArea, 2)
  const actualAreaPerHeadM2 = roundDown(area / head, 2)
  const blocks: string[] = []

  if (isBelow(area, rawRequiredArea))
    blocks.push(`${input.species === 'pigs' && !input.crossBorder ? 'TierSchTrV § 9(2)' : 'EU Reg. 1/2005'} stocking density breach: ${area} m^2 < required ${requiredFloorAreaM2} m^2 (${minPerHead} m^2/head).`)

  blocks.push(...journeyBlocks(input))

  if (input.fitToTravelVetChecked !== true)
    blocks.push('EU Reg. 1/2005 Annex I: Animals must pass explicit fitness-for-transport inspection (fitToTravelVetChecked=true) before loading.')

  return {
    cleared: blocks.length === 0,
    requiredFloorAreaM2,
    actualAreaPerHeadM2,
    minAreaPerHeadM2: minPerHead,
    blocks,
    advisory: blocks.length === 0
      ? `Transport cleared (${actualAreaPerHeadM2} m^2/head >= ${minPerHead} m^2, ${input.plannedJourneyHours}h journey).`
      : 'Do not load livestock until EU Reg. 1/2005 violations are corrected.',
  }
}
