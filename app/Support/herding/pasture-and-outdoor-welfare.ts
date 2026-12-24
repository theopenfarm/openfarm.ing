import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German TierSchG §2 & BMEL Year-Round Outdoor / Pasture Livestock Welfare Gate
 * (Ganzjährige Freilandhaltung: Weather Shelter, Dry Lying Area, Frost-Free Water,
 * Daily Inspection, Toxic-Plant Sweep & Equine Barbed-Wire Prohibition).
 */

export interface PastureOutdoorWelfareInput {
  species: 'cattle' | 'sheep_goat' | 'equine' | 'outdoor_swine'
  ambientTempC: number
  heavyRainOrWindChillActive: boolean
  /** Weather shelter / windbreak + dry drained lying area sufficient for every animal simultaneously. */
  weatherShelterAndDryLyingAreaForAll: boolean
  /** Natural shade or roofed shelter available during warm weather (>= 25 C). */
  shadeAvailableInHeat: boolean
  /** Potable water verified frost-free (heated trough or >= 2x/day manual ice clearing). */
  frostFreePotableWaterVerified: boolean
  dailyPhysicalInspectionLogged: boolean
  /** Pasture inspected for toxic plants (Jakobskreuzkraut / ragwort, Acer pseudoplatanus sycamore seeds, yew). */
  toxicPlantSweepCompleted: boolean
  /** Barbed wire used on pasture perimeter (severe injury hazard, prohibited for equines under BMEL Leitlinien). */
  barbedWireUsedOnPerimeter: boolean
  /** Mud/poaching depth at feeding/watering points (cm; > 15 cm causes footrot/hoof injury). */
  mudDepthAtFeedOrWaterCm: number
}

export interface PastureOutdoorWelfareVerdict {
  standard: 'DE-TierSchG-2-BMEL-Freilandhaltung-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluatePastureOutdoorWelfare(input: PastureOutdoorWelfareInput): PastureOutdoorWelfareVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'German TierSchG §2 (Species-Appropriate Shelter, Nutrition, Care & Daily Inspection)',
    'BMEL Leitlinien Pferdehaltung / Rinderhaltung / Freilandhaltung (Witterungsschutz, Dry Lying Area & Fencing)',
  ]

  if (!input.dailyPhysicalInspectionLogged)
    violations.push('TierSchG §2 / TierSchNutztV §4: outdoor/pasture herds require a documented daily physical welfare inspection.')
  if (!input.frostFreePotableWaterVerified)
    violations.push('TierSchG §2: unrestricted access to clean, frost-free potable water (heated trough or >= 2x/day manual de-icing) is mandatory.')
  if ((input.ambientTempC <= 0 || input.heavyRainOrWindChillActive) && !input.weatherShelterAndDryLyingAreaForAll)
    violations.push('TierSchG §2 / BMEL Freilandhaltung: cold (<= 0 C) or wet/windy outdoor keeping requires a windproof shelter and dry drained lying area for every animal simultaneously.')
  if (input.ambientTempC >= 25 && !input.shadeAvailableInHeat)
    violations.push(`TierSchG §2: pasture keeping at ${input.ambientTempC} C (>= 25 C) requires natural or artificial shade for the entire herd.`)
  if (!input.toxicPlantSweepCompleted)
    violations.push('TierSchG §2 duty of care: inspect pasture before turnout for toxic plants (Jakobskreuzkraut / ragwort, sycamore maple seeds, yew).')
  if (input.barbedWireUsedOnPerimeter && input.species === 'equine')
    violations.push('BMEL Leitlinien Pferdehaltung / TierSchG §2: barbed-wire perimeter fencing is an unacceptable injury hazard for horses; replace with smooth rails or wide electric tape.')
  else if (input.barbedWireUsedOnPerimeter)
    warnings.push('Barbed wire increases hide/udder injury risk; prefer high-tensile smooth electric fencing where feasible.')
  if (input.mudDepthAtFeedOrWaterCm > 15)
    violations.push(`TierSchG §2: deep mud (${input.mudDepthAtFeedOrWaterCm} cm > 15 cm) at feeding/watering points causes hoof rot and violates dry-standing welfare standards; relocate troughs or stabilise ground.`)

  const core = {
    standard: 'DE-TierSchG-2-BMEL-Freilandhaltung-v1' as const,
    species: input.species,
    compliant: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
