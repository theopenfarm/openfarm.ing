import type { SlurrySpreadingInput } from './slurry-spreading'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { checkDuevClosedPeriod, checkDuevPrecedingCatchCrop, duevCheck, duevDay, duevReading, duevWaterDistanceM } from './slurry-spreading'

/**
 * Field check under the German fertiliser ordinance (DüV §§ 4, 5, 6 and 13a) with the
 * rules for nitrate-polluted "red" areas: nitrogen ceilings, closed periods, soil state
 * and distance to water. The closed periods and distances are those of the slurry gate.
 *
 * A fact a rule turns on that was not given is listed in `missingFacts`, and
 * `permitted` stays false.
 *
 * Source: DüV §§ 5, 6 and 13a on gesetze-im-internet.de/d_v_2017, read 2026-12-26.
 */

export interface DuevRedZoneInput extends Pick<SlurrySpreadingInput, 'crop' | 'lastMainCropHarvestDateIso' | 'sowingDateIso' | 'autumnNitrogenNeedDocumented' | 'catchCropUsedAsFeed' | 'availableSoilNitrogenKgHa' | 'nRateKgHa' | 'ammoniumNRateKgHa'> {
  parcelName: string
  /** True when parcel lies in a state-designated nitrate-vulnerable "Rotes Gebiet" (DüV §13a). */
  inNitrateRedZoneSection13a: boolean
  /** Multi-year forage on arable land sown by 15 May follows the grassland rules (§6(8) no. 2). */
  landUse: 'arable' | 'grassland'
  /** `mineral_or_slurry` is judged as liquid manure, the stricter of the two. */
  fertiliserType: 'mineral_or_slurry' | 'solid_manure_or_compost'
  /** ISO date of planned spreading. */
  applicationDateIso: string
  /** Statutory determined N demand before red-zone deduction (kg N/ha). */
  calculatedNDemandKgHa: number
  /** Planned total N applied on parcel this season (kg N/ha). */
  plannedTotalNKgHa: number
  /** Planned organic N applied on THIS parcel this year (kg N/ha; capped at 170 per parcel in §13a!). */
  parcelOrganicNKgHa: number
  /** Soil state (DüV §5(1): flooded, waterlogged, snow-covered, or frozen). */
  soilFloodedWaterloggedSnowOrFrozen: boolean
  slopeTowardWaterPercent: number
  waterwayDistanceM: number
  boundarySpreadingDeviceUsed: boolean
  /** §5(3) sentences 2 and 3, arable on a slope by water: worked in at once, or sown with a crop that covers the soil. */
  slopeIncorporationOrCoverMet?: boolean
  /** Red area, organic fertiliser: the laboratory analysis a state may require. */
  manureLabAnalysisOnFile?: boolean
  /** Red area, arable: the yearly soil sample a state may require. */
  annualSoilNminSampleOnFile?: boolean
  /** Red area, crop sown after 1 February: catch crop until 15 January, or exempt (harvest after 1 October, under 550 mm rain). */
  catchCropGrownBeforeSpringCrop?: boolean
  isSpringCropFollowing?: boolean
}

export interface DuevRedZoneVerdict {
  standard: 'DE-DueV-4-5-6-13a-RedZone-v1'
  permitted: boolean
  /** null when the facts that decide the closed period are missing. */
  inBlockingPeriod: boolean | null
  effectiveNCapKgHa: number
  minWaterwayBufferM: number
  /** Facts a rule turns on that were not given, or cannot be read. */
  missingFacts: string[]
  violations: string[]
  warnings: string[]
  notAssessed: string[]
  legalReferences: string[]
  verdictSha256: string
}

const NOT_ASSESSED = [
  'Holding average of 170 kg organic N per hectare (DüV §6(4))',
  'Incorporation time and strip application of liquid manure (DüV §6(1) and (3))',
  'State rules that shift closed periods or add to them, water protection zones, and nature protection rules',
]

/** Differences below this are binary arithmetic, not nitrogen. */
const EPSILON = 1e-9

export function evaluateDuevRedZoneCompliance(input: DuevRedZoneInput): DuevRedZoneVerdict {
  const check = duevCheck()
  const { blocks: violations, advisories: warnings, fact } = check
  const redArea = input.inNitrateRedZoneSection13a
  const arable = input.landUse === 'arable'
  const solid = input.fertiliserType === 'solid_manure_or_compost'
  const legalReferences = [
    'DüV §4 & §13a(2) nos. 1 & 2 (Nitrate Red-Zone -20% N Reduction, Parcel 170 kg Organic N Cap)',
    'DüV §13a(2) no. 7 & §13a(3) nos. 1 & 3 (Catch Crop, Manure Analysis & Nmin by State Rule)',
    'DüV §5(1)-(3) (Soil Absorption Readiness & Waterway Slope Distance Buffers)',
    'DüV §6(8), (9), (11) & §13a(2) nos. 3-6 (Statutory Closed Periods / Sperrfristen and Autumn Caps)',
  ]

  const nCap = redArea ? input.calculatedNDemandKgHa * 8 / 10 : input.calculatedNDemandKgHa
  const effectiveNCapKgHa = Number(nCap.toFixed(1))
  if (!(input.plannedTotalNKgHa <= nCap + EPSILON)) {
    violations.push(redArea
      ? `DüV §13a(2) no. 1: planned N (${input.plannedTotalNKgHa} kg/ha) exceeds the mandatory -20% Red-Zone cap (${effectiveNCapKgHa} kg/ha of ${input.calculatedNDemandKgHa} kg/ha demand).`
      : `DüV §4: planned N (${input.plannedTotalNKgHa} kg/ha) exceeds calculated crop N demand (${effectiveNCapKgHa} kg/ha).`)
  }

  if (redArea) {
    warnings.push('The law takes the 20% off the summed need of all red fields of the holding. This check takes it off this field alone.')
    if (!(input.parcelOrganicNKgHa <= 170))
      violations.push(`DüV §13a(2) no. 2: Red-Zone parcel organic N (${input.parcelOrganicNKgHa} kg/ha) exceeds the strict 170 kg N/ha per-parcel ceiling.`)
    if ((solid || input.parcelOrganicNKgHa > 0) && fact('manureLabAnalysisOnFile', input.manureLabAnalysisOnFile) === false)
      violations.push('DüV §13a(3) no. 1: where the state requires it, organic fertiliser in a red area needs a laboratory nutrient analysis (Wirtschaftsdüngeranalyse) before spreading.')
    if (arable && fact('annualSoilNminSampleOnFile', input.annualSoilNminSampleOnFile) === false)
      violations.push('DüV §13a(3) no. 3: where the state requires it, arable land in a red area needs a yearly soil Nmin sample before fertilising.')
    if (arable && springCropFollows())
      checkDuevPrecedingCatchCrop('catchCropGrownBeforeSpringCrop', input.catchCropGrownBeforeSpringCrop, check)
  }

  function springCropFollows(): boolean {
    if (input.crop === 'spring_sown_crop')
      return true
    // An autumn crop answers the question; vegetables and forage may be sown on either side of 1 February.
    const answered = input.crop !== undefined && input.crop !== 'vegetables_or_berries' && input.crop !== 'field_forage'
    return (answered ? input.isSpringCropFollowing : fact('isSpringCropFollowing', input.isSpringCropFollowing)) === true
  }

  if (input.soilFloodedWaterloggedSnowOrFrozen)
    violations.push('DüV §5(1): fertiliser spreading is strictly prohibited on flooded, waterlogged, snow-covered, or frozen soils.')

  const slope = input.slopeTowardWaterPercent
  const { requiredM: minWaterwayBufferM, slopeM } = duevWaterDistanceM(slope, input.boundarySpreadingDeviceUsed)
  if (!(input.waterwayDistanceM >= minWaterwayBufferM))
    violations.push(`DüV §5(${slopeM === minWaterwayBufferM ? 3 : 2}): waterway distance (${input.waterwayDistanceM} m) is below the required ${minWaterwayBufferM} m buffer for ${slope}% slope.`)
  if (arable && (slope >= 15 || (slope >= 5 && input.waterwayDistanceM < 20)) && fact('slopeIncorporationOrCoverMet', input.slopeIncorporationOrCoverMet) === false)
    violations.push(`DüV §5(3): at ${slope}% slope by water, bare arable land needs fertiliser worked in at once, and sown land a crop that covers the soil, mulch or direct sowing.`)
  const nRate = duevReading(input.nRateKgHa)
  if (slope >= 10 && input.calculatedNDemandKgHa > 80 && fact('nRateKgHa', nRate) !== null && nRate! > 80)
    violations.push(`DüV §5(3): from 10% slope a single dose may not exceed 80 kg total N/ha (planned: ${nRate} kg).`)
  if (redArea)
    warnings.push(`A state may require ${slope >= 10 ? 10 : 5} m to the top of the bank in red areas (DüV §13a(3) no. 4). Check the state rules.`)

  const day = fact('applicationDateIso', duevDay(input.applicationDateIso))
  const inBlockingPeriod = day === null
    ? null
    : checkDuevClosedPeriod({ ...input, day, arable, redArea, nRateKgHa: nRate, solidManureOrCompost: solid }, check)

  const missingFacts = [...check.missing]
  if (missingFacts.length > 0)
    violations.push(`Held back: the rules cannot be checked without ${missingFacts.join(', ')}.`)

  const core = {
    standard: 'DE-DueV-4-5-6-13a-RedZone-v1' as const,
    parcelName: input.parcelName.trim().slice(0, 120),
    permitted: violations.length === 0,
    inBlockingPeriod,
    effectiveNCapKgHa,
    minWaterwayBufferM,
    missingFacts,
    violations,
    warnings,
    notAssessed: NOT_ASSESSED,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
