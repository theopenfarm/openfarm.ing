import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Wild Bird Deterrence & Nesting / Habitat Protection Compliance Gate under:
 * - German Federal Nature Conservation Act (BNatSchG §39(5), §44(1) Nr. 1-3, §45(7))
 * - EU Birds Directive 2009/147/EC (Strict Protection of All Wild European Birds)
 * - German TA Lärm / Nachtruhe (22:00-06:00 acoustic quiet hours)
 */

export const BIRD_SPECIES_GROUPS = [
  'starling_or_corvid_crop_damage',
  'pigeon_or_goose_crop_damage',
  'raptor_or_owl',
  'crane_or_stork',
  'ground_nester_lapwing_skylark_curlew',
] as const
export type BirdSpeciesGroup = typeof BIRD_SPECIES_GROUPS[number]

export const DETERRENT_METHODS = [
  'visual_drone_patrol_standoff',
  'directional_bioacoustic',
  'laser_optical_sweep',
  'pyrotechnic_gas_cannon',
  'lethal_or_physical_capture',
] as const
export type BirdDeterrentMethod = typeof DETERRENT_METHODS[number]

const STRICTLY_PROTECTED_GROUPS = new Set<BirdSpeciesGroup>([
  'raptor_or_owl',
  'crane_or_stork',
  'ground_nester_lapwing_skylark_curlew',
])

export interface BirdDeterrenceCheckInput {
  speciesGroup: BirdSpeciesGroup
  method: BirdDeterrentMethod
  monthNumber: number
  localHour24: number
  /** True when operating inside or bordering a designated EU SPA (Vogelschutzgebiet) or wetland. */
  insideSpaOrWetland: boolean
  /** True when active nests or ground-nesting broods are known/suspected in the parcel. */
  activeNestingSitePresent: boolean
  /** Explicit written state nature-conservation derogation under BNatSchG §45(7). */
  section45DerogationRef?: string
  /** Distance to nearest residential dwelling (m), for Nachtruhe / TA Lärm acoustic check. */
  distanceToDwellingM: number
  /** Minimum aircraft/device horizontal standoff from birds (m). */
  standoffDistanceM: number
}

export interface BirdDeterrenceVerdict {
  standard: 'DE-BNatSchG-44-EU-Birds-2009-147-v1'
  permitted: boolean
  breedingSeasonWindowActive: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateBirdDeterrenceCompliance(input: BirdDeterrenceCheckInput): BirdDeterrenceVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'BNatSchG §39(5) (General Habitat & 1 March - 30 September Nesting Protection)',
    'BNatSchG §44(1) Nr. 1-3 & §45(7) (Strict Protection of European Wild Birds & Derogations)',
    'EU Birds Directive 2009/147/EC Art. 5 & Art. 9',
    'German TA Lärm / State Immission Law (Nachtruhe 22:00-06:00)',
  ]

  const breedingSeasonWindowActive = input.monthNumber >= 3 && input.monthNumber <= 9
  const hasDerogation = Boolean(String(input.section45DerogationRef ?? '').trim())
  const isQuietHours = input.localHour24 >= 22 || input.localHour24 < 6

  if (input.method === 'lethal_or_physical_capture') {
    violations.push('BNatSchG §44(1) Nr. 1 & EU Birds Directive Art. 5: Open Farming enforces strictly non-lethal deterrence; lethal or physical capture methods are unconditionally blocked.')
  }

  if (STRICTLY_PROTECTED_GROUPS.has(input.speciesGroup) && !hasDerogation) {
    violations.push(`BNatSchG §44(1) Nr. 2: strictly protected bird group "${input.speciesGroup}" may not be actively deterred without an explicit written BNatSchG §45(7) derogation.`)
  }

  if (input.activeNestingSitePresent) {
    violations.push('BNatSchG §44(1) Nr. 2-3: active nests or breeding broods are present in the parcel; deliberate disturbance during breeding/rearing is prohibited.')
  }

  if (input.insideSpaOrWetland && !hasDerogation) {
    violations.push('BNatSchG §33 / §44 & EU Birds Directive: active deterrence inside a Vogelschutzgebiet (SPA) or protected wetland requires written nature-conservation authority consent.')
  }

  if (breedingSeasonWindowActive && !hasDerogation && input.method === 'pyrotechnic_gas_cannon') {
    violations.push('BNatSchG §39 / §44: pyrotechnic or gas-cannon scaring during the 1 March - 30 September breeding season disturbs non-target nesting birds; use targeted visual cues or obtain written §45(7) consent.')
  }

  if (isQuietHours && (input.method === 'directional_bioacoustic' || input.method === 'pyrotechnic_gas_cannon') && input.distanceToDwellingM < 500) {
    violations.push(`Nachtruhe (22:00-06:00) / TA Lärm: acoustic bird deterrence within 500 m of dwellings (${input.distanceToDwellingM} m) is prohibited during night quiet hours.`)
  }

  if (input.standoffDistanceM < 25) {
    violations.push(`Minimum non-lethal standoff (${input.standoffDistanceM} m < 25 m) breached; never chase or dive toward bird flocks (TierSchG §1 / §3).`)
  }

  if (breedingSeasonWindowActive && violations.length === 0) {
    warnings.push('1 March - 30 September nesting season active: limit deterrence strictly to crop-damaging flocks outside nesting hedges and rotate cues to avoid habituation.')
  }

  const core = {
    standard: 'DE-BNatSchG-44-EU-Birds-2009-147-v1' as const,
    speciesGroup: input.speciesGroup,
    method: input.method,
    permitted: violations.length === 0,
    breedingSeasonWindowActive,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
