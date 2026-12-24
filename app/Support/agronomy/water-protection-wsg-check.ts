import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German Water Resources Act (WHG §§ 51, 52) & State Drinking-Water Protection
 * Ordinances (WSG-VO / SchALVO) Zones I, II, III/IIIA/IIIB Agricultural Gate.
 */

export const WSG_ZONES = ['none', 'zone_I_wellhead', 'zone_II_inner', 'zone_III_outer'] as const
export type WsgZone = typeof WSG_ZONES[number]

export interface WsgProtectionInput {
  parcelName: string
  wsgZone: WsgZone
  /** Any agricultural traffic, grazing, tillage, spraying, or fertilisation planned. */
  agriculturalActivityPlanned: boolean
  /** Slurry, liquid manure, digestate, or grazing planned. */
  slurryManureOrGrazingPlanned: boolean
  /** Plant-protection product carries a BVL W-Auflage / NG groundwater restriction. */
  pppHasGroundwaterOrWZoneRestriction: boolean
  /** Field-edge solid manure/silage clamp stockpiling planned. */
  fieldEdgeManureOrSilageClampPlanned: boolean
  /** Autumn post-harvest soil residual nitrate (kg NO3-N/ha; SchALVO benchmark <= 45 kg/ha). */
  autumnResidualNitrateKgHa?: number
  writtenWaterAuthorityExemptionRef?: string
}

export interface WsgProtectionVerdict {
  standard: 'DE-WHG-51-52-WSG-SchALVO-v1'
  permitted: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateWsgProtectionZone(input: WsgProtectionInput): WsgProtectionVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const hasExemption = Boolean(String(input.writtenWaterAuthorityExemptionRef ?? '').trim())
  const legalReferences = [
    'German WHG §§ 51, 52 (Drinking-Water Protection Areas / Wasserschutzgebiete Zones I-III)',
    'State WSG-VO & SchALVO (W-Auflage PPP Prohibitions, Slurry/Clamp Bans & <= 45 kg Autumn Nmin)',
  ]

  if (input.wsgZone === 'zone_I_wellhead' && input.agriculturalActivityPlanned) {
    violations.push('WHG §52 / WSG Zone I (Fassungsbereich): all agricultural entry, tillage, grazing, fertilisation, and spraying are strictly prohibited.')
  }
  else if (input.wsgZone === 'zone_II_inner') {
    if (input.slurryManureOrGrazingPlanned && !hasExemption)
      violations.push('WHG §52 / WSG Zone II (Engere Schutzzone): spreading liquid slurry/manure/digestate or livestock grazing is prohibited to prevent microbial groundwater contamination.')
    if (input.fieldEdgeManureOrSilageClampPlanned)
      violations.push('WHG §52 / WSG Zone II: field-edge manure stockpiling and open silage clamps are strictly prohibited.')
    if (input.pppHasGroundwaterOrWZoneRestriction)
      violations.push('PflSchAnwV / WSG Zone II: plant-protection products carrying W-Auflagen or NG groundwater restrictions are strictly prohibited.')
  }
  else if (input.wsgZone === 'zone_III_outer') {
    if (input.pppHasGroundwaterOrWZoneRestriction)
      violations.push('PflSchAnwV / WSG Zone III: plant-protection products with W-Auflagen / NG groundwater bans are prohibited inside drinking-water catchment areas.')
    if (input.fieldEdgeManureOrSilageClampPlanned && !hasExemption)
      warnings.push('WSG Zone III: verify state WSG-VO rules for field-edge solid manure clamps (impermeable cover, dry matter >= 25%, location rotation).')
  }

  if (input.wsgZone !== 'none' && input.autumnResidualNitrateKgHa !== undefined && input.autumnResidualNitrateKgHa > 45) {
    warnings.push(`WSG / SchALVO autumn nitrate alert: residual soil nitrate (${input.autumnResidualNitrateKgHa} kg N/ha > 45 kg/ha) triggers enhanced nitrate-leaching review and mandatory winter catch crops.`)
  }

  const core = {
    standard: 'DE-WHG-51-52-WSG-SchALVO-v1' as const,
    parcelName: input.parcelName.trim().slice(0, 120),
    wsgZone: input.wsgZone,
    permitted: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
