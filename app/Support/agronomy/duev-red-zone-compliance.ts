import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German Fertiliser Ordinance (DüV §§ 4, 5, 6, 13a) Red-Area (Nitratbelastete /
 * Rote Gebiete) Mandatory -20% N Reduction, Parcel-Level 170 kg Organic N Cap,
 * Winter Closed Periods (Sperrfristen), Soil Condition & Waterway Slope Buffers.
 */

export interface DuevRedZoneInput {
  parcelName: string
  /** True when parcel lies in a state-designated nitrate-vulnerable "Rotes Gebiet" (DüV §13a). */
  inNitrateRedZoneSection13a: boolean
  landUse: 'arable' | 'grassland'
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
  /** DüV §13a red-zone mandatory lab/soil prerequisites. */
  manureLabAnalysisOnFile?: boolean
  annualSoilNminSampleOnFile?: boolean
  catchCropGrownBeforeSpringCrop?: boolean
  isSpringCropFollowing?: boolean
}

export interface DuevRedZoneVerdict {
  standard: 'DE-DueV-4-5-6-13a-RedZone-v1'
  permitted: boolean
  effectiveNCapKgHa: number
  minWaterwayBufferM: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateDuevRedZoneCompliance(input: DuevRedZoneInput): DuevRedZoneVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'DüV §4 & §13a(2) (Nitrate Red-Zone -20% N Reduction, Parcel 170 kg Organic N Cap, Nmin & Catch Crop)',
    'DüV §5(1)-(3) (Soil Absorption Readiness & Waterway Slope Distance Buffers)',
    'DüV §6(8) (Statutory Winter Closed Periods / Sperrfristen)',
  ]

  const effectiveNCapKgHa = input.inNitrateRedZoneSection13a
    ? Number((input.calculatedNDemandKgHa * 0.8).toFixed(1))
    : input.calculatedNDemandKgHa

  if (input.plannedTotalNKgHa > effectiveNCapKgHa) {
    violations.push(input.inNitrateRedZoneSection13a
      ? `DüV §13a(2) Nr. 1: planned N (${input.plannedTotalNKgHa} kg/ha) exceeds the mandatory -20% Red-Zone cap (${effectiveNCapKgHa} kg/ha of ${input.calculatedNDemandKgHa} kg/ha demand).`
      : `DüV §4: planned N (${input.plannedTotalNKgHa} kg/ha) exceeds calculated crop N demand (${effectiveNCapKgHa} kg/ha).`)
  }

  if (input.inNitrateRedZoneSection13a) {
    if (input.parcelOrganicNKgHa > 170)
      violations.push(`DüV §13a(2) Nr. 2: Red-Zone parcel organic N (${input.parcelOrganicNKgHa} kg/ha) exceeds the strict 170 kg N/ha per-parcel ceiling.`)
    if (input.fertiliserType !== 'mineral_or_slurry' || input.parcelOrganicNKgHa > 0) {
      if (input.manureLabAnalysisOnFile !== true)
        violations.push('DüV §13a(2) Nr. 5: Red-Zone organic fertiliser application requires a current laboratory nutrient analysis (Wirtschaftsdüngeranalyse).')
    }
    if (input.annualSoilNminSampleOnFile !== true)
      violations.push('DüV §13a(2) Nr. 6: Red-Zone parcels require annual farm-specific soil Nmin sampling before fertilising.')
    if (input.isSpringCropFollowing && input.catchCropGrownBeforeSpringCrop !== true)
      violations.push('DüV §13a(2) Nr. 7: Red-Zone parcels require a catch crop (Zwischenfrucht) before spring crops to permit spring N fertilisation.')
  }

  if (input.soilFloodedWaterloggedSnowOrFrozen) {
    violations.push('DüV §5(1): fertiliser spreading is strictly prohibited on flooded, waterlogged, snow-covered, or frozen soils.')
  }

  // Waterway slope buffers (DüV §5(2)-(3))
  let minWaterwayBufferM = input.boundarySpreadingDeviceUsed ? 1 : 4
  if (input.slopeTowardWaterPercent >= 15)
    minWaterwayBufferM = 10
  else if (input.slopeTowardWaterPercent >= 10)
    minWaterwayBufferM = 5
  else if (input.slopeTowardWaterPercent >= 5)
    minWaterwayBufferM = 3
  if (input.waterwayDistanceM < minWaterwayBufferM) {
    violations.push(`DüV §5(2)-(3): waterway distance (${input.waterwayDistanceM} m) is below the required ${minWaterwayBufferM} m buffer for ${input.slopeTowardWaterPercent}% slope.`)
  }

  // Winter closed periods (DüV §6(8))
  const dateMs = Date.parse(input.applicationDateIso)
  if (!Number.isFinite(dateMs)) {
    violations.push('Unreadable application date; DüV Sperrfrist check failed closed.')
  }
  else {
    const dt = new Date(dateMs)
    const month = dt.getUTCMonth() + 1
    const day = dt.getUTCDate()
    const inSolidManureBan = month === 12 || (month === 1 && day <= 15)
    const inGrasslandBan = month === 11 || month === 12 || month === 1
    const inArableBan = month === 10 || month === 11 || month === 12 || month === 1
    if (input.fertiliserType === 'solid_manure_or_compost' && inSolidManureBan) {
      violations.push('DüV §6(8): solid hoofed-animal manure and compost are barred during the 1 Dec to 15 Jan Sperrfrist.')
    }
    else if (input.fertiliserType === 'mineral_or_slurry') {
      if (input.landUse === 'grassland' && inGrasslandBan)
        violations.push('DüV §6(8): grassland N fertilisation is barred during the 1 Nov to 31 Jan Sperrfrist.')
      else if (input.landUse === 'arable' && inArableBan)
        violations.push('DüV §6(8): arable N fertilisation is barred during the autumn/winter Sperrfrist (until 31 Jan).')
    }
  }

  const core = {
    standard: 'DE-DueV-4-5-6-13a-RedZone-v1' as const,
    parcelName: input.parcelName.trim().slice(0, 120),
    permitted: violations.length === 0,
    effectiveNCapKgHa,
    minWaterwayBufferM,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
