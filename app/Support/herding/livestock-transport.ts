/**
 * Livestock Transport Welfare Gate (EU Council Regulation (EC) No 1/2005).
 *
 * Checks minimum floor area (m^2/head), maximum journey duration (standard 8h vs
 * Type-2 ventilated long-distance vehicle), and ambient heat transport ban (> 30 C).
 */

export interface LivestockTransportInput {
  species: 'cattle' | 'pigs' | 'sheep' | 'horses'
  headCount: number
  averageLiveweightKg: number
  trailerFloorAreaM2: number
  plannedJourneyHours: number
  ambientTempC: number
  type2VentilatedVehicle?: boolean
  fitToTravelVetChecked?: boolean
}

export interface LivestockTransportVerdict {
  cleared: boolean
  requiredFloorAreaM2: number
  actualAreaPerHeadM2: number
  minAreaPerHeadM2: number
  blocks: string[]
  advisory: string
}

function minSpaceM2PerHead(species: LivestockTransportInput['species'], weightKg: number): number {
  if (species === 'cattle')
    return weightKg >= 550 ? 1.6 : weightKg >= 325 ? 1.3 : 0.95
  if (species === 'pigs')
    return Math.max(0.42, Number((weightKg / 235).toFixed(2)))
  if (species === 'horses')
    return 1.75
  // sheep
  return weightKg >= 55 ? 0.35 : 0.25
}

const VALID_TRANSPORT_SPECIES = new Set(['cattle', 'pigs', 'sheep', 'horses'])

export function evaluateLivestockTransport(input: LivestockTransportInput): LivestockTransportVerdict {
  const validSpecies = VALID_TRANSPORT_SPECIES.has(input.species)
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
  const head = Math.max(1, Math.floor(Number(input.headCount)))
  const area = Number(input.trailerFloorAreaM2)
  const minPerHead = minSpaceM2PerHead(input.species, input.averageLiveweightKg)
  const requiredFloorAreaM2 = Number((head * minPerHead).toFixed(2))
  const actualAreaPerHeadM2 = Number((area / head).toFixed(2))
  const blocks: string[] = []

  if (area < requiredFloorAreaM2)
    blocks.push(`EU Reg. 1/2005 stocking density breach: ${area} m^2 < required ${requiredFloorAreaM2} m^2 (${minPerHead} m^2/head).`)

  if (input.ambientTempC > 30 && !input.type2VentilatedVehicle)
    blocks.push(`Heat transport ban: ambient ${input.ambientTempC} C exceeds 30 C ceiling without active Type-2 temperature-controlled ventilation.`)
  else if (input.ambientTempC > 35)
    blocks.push(`Extreme heat (${input.ambientTempC} C > 35 C): postpone livestock transport to cool pre-dawn hours.`)

  const maxHours = input.type2VentilatedVehicle ? 14 : 8
  if (input.plannedJourneyHours > maxHours)
    blocks.push(`Planned journey (${input.plannedJourneyHours}h) exceeds ${maxHours}h limit without mandatory rest/watering stop.`)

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
