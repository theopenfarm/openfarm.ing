import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Plant-Protection Product Chemical Store, Fill-Station Backflow Prevention,
 * and Waste/Container Disposal Compliance Gate under:
 * - German TRGS 510 (Storage of Hazardous Substances in Portable Containers)
 * - GefStoffV §8 (Original Labelled Containers, No Decanting)
 * - WHG / AwSV (Secondary Containment Bund Volume & Zero Drain Discharge)
 * - PflSchG §9 & §12(5) (Sachkunde Access Lock & Mandatory Disposal of Banned Stock)
 * - DIN EN 1717 Category 5 Air-Gap Backflow Prevention & PAMIRA Empty-Container Rinse
 */

export interface PppStorageCheckInput {
  storeName?: string
  /** Store is locked and accessible exclusively to PflSchG §9 Sachkunde holders. */
  lockedSachkundeOnlyAccess: boolean
  /** All products stored exclusively in intact original manufacturer containers with legible labels. */
  originalLabelledContainersOnly: boolean
  /** Separated from food, animal feed, seed, and living/social rooms (TRGS 510). */
  separatedFromFoodAndFeed: boolean
  /** Total liquid plant-protection product volume stored (L). */
  totalLiquidVolumeLiters: number
  /** Volume of the single largest liquid container (L). */
  largestContainerLiters: number
  /** Certified liquid-tight secondary containment bund (Auffangwanne) capacity (L). */
  containmentBundCapacityLiters: number
  /** True if the store lies in a designated water protection zone (WSG), requiring 100% total bunding. */
  inWaterProtectionZone: boolean
  /** Zero open floor drains connected to storm or foul sewers inside the chemical store. */
  floorDrainsSealedOrAbsent: boolean
  /** Current store ambient temperature (C); must remain frost-free (>= 5 C) and below 30 C. */
  storeTempC: number
  /** Current REACH Art. 31 Safety Data Sheets (Sicherheitsdatenblätter) & inventory list available. */
  safetyDataSheetsAndInventoryCurrent: boolean
  /** Emergency eye-wash bottle, chemical spill binder (Bindemittel), and fire extinguisher present. */
  emergencySpillAndEyewashKitReady: boolean
  /** Count of expired/revoked products past their Aufbrauchfrist still sitting in active stock (must be 0; quarantine for hazardous disposal). */
  expiredPastUseUpProductsInActiveStock: number
  /** Sprayer fill station uses DIN EN 1717 Category 5 free air gap (or dedicated transfer tank) to protect potable water supply. */
  fillStationEn1717AirGapVerified: boolean
  /** Empty PPP canisters triple-rinsed into sprayer tank and staged dry/open for PAMIRA collection. */
  emptyContainersTripleRinsedPamira: boolean
}

export interface PppStorageVerdict {
  standard: 'DE-TRGS510-WHG-PflSchG-Storage-v1'
  compliant: boolean
  requiredBundLiters: number
  bundDeficitLiters: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluatePppStorageCompliance(input: PppStorageCheckInput): PppStorageVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'TRGS 510 (Storage of Hazardous Substances in Portable Containers)',
    'GefStoffV §8 & REACH Art. 31 (Original Containers & Safety Data Sheets)',
    'WHG / AwSV (Secondary Containment Bunds & Zero Sewer Discharge)',
    'PflSchG §9 & §12(5) (Sachkunde Access & Banned-Stock Disposal Duty)',
    'DIN EN 1717 Category 5 (Potable Water Backflow Protection) & PAMIRA',
  ]

  if (!input.lockedSachkundeOnlyAccess)
    violations.push('PflSchG §9 / TRGS 510: plant-protection store must remain locked with access restricted solely to Sachkunde holders.')
  if (!input.originalLabelledContainersOnly)
    violations.push('GefStoffV §8(5): decanting PPP into unlabelled or food/beverage containers is strictly prohibited; use intact original containers only.')
  if (!input.separatedFromFoodAndFeed)
    violations.push('TRGS 510: plant-protection products must be strictly separated from food, animal feed, and treated seed.')
  if (!input.floorDrainsSealedOrAbsent)
    violations.push('WHG / AwSV: floor drains inside the chemical store must be absent or permanently sealed to prevent groundwater/sewer contamination.')

  const requiredBundLiters = Math.ceil(
    input.inWaterProtectionZone
      ? input.totalLiquidVolumeLiters
      : Math.max(input.totalLiquidVolumeLiters * 0.1, input.largestContainerLiters),
  )
  const bundDeficitLiters = Math.max(0, Number((requiredBundLiters - input.containmentBundCapacityLiters).toFixed(1)))
  if (bundDeficitLiters > 0) {
    violations.push(`WHG / AwSV secondary containment breach: bund holds ${input.containmentBundCapacityLiters} L but ${input.inWaterProtectionZone ? 'WSG 100% rule' : '10% total / 100% largest container rule'} requires >= ${requiredBundLiters} L (deficit ${bundDeficitLiters} L).`)
  }

  if (input.storeTempC < 5)
    violations.push(`TRGS 510 / product stability: chemical store temperature (${input.storeTempC} C) is below 5 C frost-free threshold (container rupture risk).`)
  else if (input.storeTempC > 30)
    warnings.push(`Chemical store temperature (${input.storeTempC} C > 30 C): improve ventilation/shading to prevent vapour buildup and formulation degradation.`)

  if (!input.safetyDataSheetsAndInventoryCurrent)
    violations.push('REACH Art. 31 / GefStoffV §6: up-to-date Safety Data Sheets (Sicherheitsdatenblätter) and chemical stock register must be maintained.')
  if (!input.emergencySpillAndEyewashKitReady)
    violations.push('TRGS 510 / SVLFG: eye-wash kit, chemical spill absorbent (Bindemittel), and rated fire extinguisher must be stationed at the store.')
  if (input.expiredPastUseUpProductsInActiveStock > 0) {
    violations.push(`PflSchG §12(5) Entsorgungspflicht: ${input.expiredPastUseUpProductsInActiveStock} product(s) past their Aufbrauchfrist remain in active stock; segregate in a locked hazardous-waste disposal box immediately.`)
  }
  if (!input.fillStationEn1717AirGapVerified) {
    violations.push('DIN EN 1717 Category 5 / WHG: sprayer fill station lacks verified free air gap (or intermediate tank) preventing PPP back-siphoning into potable water lines.')
  }
  if (!input.emptyContainersTripleRinsedPamira) {
    warnings.push('Triple-rinse empty containers into the sprayer tank and stage them dry and uncapped for PAMIRA collection.')
  }

  const core = {
    standard: 'DE-TRGS510-WHG-PflSchG-Storage-v1' as const,
    storeName: (input.storeName ?? '').trim().slice(0, 120),
    compliant: violations.length === 0,
    requiredBundLiters,
    bundDeficitLiters,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
