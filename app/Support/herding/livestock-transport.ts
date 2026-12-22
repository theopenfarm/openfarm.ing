/**
 * Livestock Transport Welfare Gate (EU Council Regulation (EC) No 1/2005).
 *
 * Checks minimum floor area (m^2/head), maximum journey duration (standard 8h vs
 * Type-2 ventilated long-distance vehicle), and ambient heat transport ban (> 30 C).
 */

import { isBelow, roundDown, roundUp } from '../limits'

export const TRANSPORT_SPECIES = ['cattle', 'pigs', 'sheep', 'horses'] as const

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
}

export interface LivestockTransportVerdict {
  cleared: boolean
  requiredFloorAreaM2: number
  actualAreaPerHeadM2: number
  minAreaPerHeadM2: number
  blocks: string[]
  advisory: string
}

function minSpaceM2PerHead(
  species: LivestockTransportInput['species'],
  weightKg: number,
  unshornOrPregnant: boolean,
): number {
  if (species === 'cattle') {
    // EU Reg. 1/2005 Annex I Ch. VII: very heavy cattle > 700 kg require > 1.60 m^2/head
    if (weightKg > 700)
      return 1.6 + ((weightKg - 700) / 100) * 0.25 + 0.2
    return weightKg >= 550 ? 1.6 : weightKg >= 325 ? 1.3 : 0.95
  }
  if (species === 'pigs')
    return Math.max(0.42, weightKg / 235)
  if (species === 'horses')
    return 1.75
  // sheep (shorn vs unshorn / heavily pregnant ewes per EU Reg. 1/2005 Annex I Ch. VII)
  if (unshornOrPregnant)
    return weightKg >= 55 ? 0.5 : 0.4
  return weightKg >= 55 ? 0.35 : 0.25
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
  const rawMinPerHead = minSpaceM2PerHead(input.species, input.averageLiveweightKg, input.unshornOrPregnant !== false)
  const rawRequiredArea = head * rawMinPerHead
  const minPerHead = roundUp(rawMinPerHead, 2)
  const requiredFloorAreaM2 = roundUp(rawRequiredArea, 2)
  const actualAreaPerHeadM2 = roundDown(area / head, 2)
  const blocks: string[] = []

  if (isBelow(area, rawRequiredArea))
    blocks.push(`EU Reg. 1/2005 stocking density breach: ${area} m^2 < required ${requiredFloorAreaM2} m^2 (${minPerHead} m^2/head).`)

  if (input.ambientTempC > 30 && !input.type2VentilatedVehicle)
    blocks.push(`Heat transport ban: ambient ${input.ambientTempC} C exceeds 30 C ceiling without active Type-2 temperature-controlled ventilation.`)
  else if (input.ambientTempC > 35)
    blocks.push(`Extreme heat (${input.ambientTempC} C > 35 C): postpone livestock transport to cool pre-dawn hours.`)

  if (input.ambientTempC < -5)
    blocks.push(`Extreme cold (${input.ambientTempC} C < -5 C): postpone livestock transport per EU Reg. 1/2005 Annex I thermal safety floor.`)
  else if (input.ambientTempC < 0 && !input.type2VentilatedVehicle)
    blocks.push(`Cold transport ban: ambient ${input.ambientTempC} C is below 0 C without insulated Type-2 climate-controlled transport.`)

  // EU Reg. 1/2005 Annex I Ch. V: domestic equidae (horses) require watering/rest at least every 8 hours.
  const maxHours = input.species === 'horses' ? 8 : (input.type2VentilatedVehicle ? 14 : 8)
  if (input.plannedJourneyHours > maxHours)
    blocks.push(`Planned journey (${input.plannedJourneyHours}h) exceeds ${maxHours}h limit for ${input.species} without mandatory rest/watering stop.`)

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
