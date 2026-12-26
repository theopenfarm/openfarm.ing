import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German KrWG (Kreislaufwirtschaftsgesetz), AVV 02 01 08* Hazardous Agrochemical
 * Waste Disposal, PAMIRA Empty-Container Triple-Rinse, PflSchG §12(5) Mandatory
 * Disposal (Entsorgungspflicht), and WHG §§ 32/48 Rinsate Dilution Gate.
 */

export type RinsateHandlingMethod
  = | 'in_field_1_to_10_dilution_on_treated_crop'
    | 'closed_phytobac_or_biobed'
    | 'yard_drain_or_ditch_discharge'
    | 'unrinsed_dumping'

export interface PppDisposalInput {
  /** Number of expired/revoked PPP units past Aufbrauchfrist requiring AVV 02 01 08* disposal. */
  bannedOrExpiredUnitsCount: number
  quarantinedSeparatelyFromActiveStock: boolean
  certifiedHazardousWasteTransferReceiptOnFile?: boolean
  /** Empty PPP containers handling (PAMIRA standard). */
  emptyContainersTripleOrPressureRinsed: boolean
  emptyContainersDrainedDriedCapsRemoved: boolean
  disposedViaPamiraOrLicensedCollector: boolean
  burnedOrMunicipalWasteUsed: boolean
  /** Tank rinsate / washwater handling. */
  rinsateHandling: RinsateHandlingMethod
  inFieldRinsateExceedsLabelMaxRate?: boolean
}

export interface PppDisposalVerdict {
  standard: 'DE-KrWG-AVV-020108-PAMIRA-WHG-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluatePppDisposalCompliance(input: PppDisposalInput): PppDisposalVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'PflSchG §12(5) (Mandatory Disposal / Entsorgungspflicht of Revoked & Expired PPP)',
    'German KrWG §28 & AVV 02 01 08* (Hazardous Agrochemical Waste & Disposal Receipts)',
    'PAMIRA Standard (Triple/Pressure-Rinse, Drain, Dry & Certified Return)',
    'German WHG §§ 32, 48 (Strict Prohibition of Rinsate Discharge to Drains, Yards, or Surface Water)',
  ]

  if (input.bannedOrExpiredUnitsCount > 0) {
    if (!input.quarantinedSeparatelyFromActiveStock)
      violations.push(`PflSchG §12(5): ${input.bannedOrExpiredUnitsCount} expired/revoked PPP unit(s) must be physically quarantined and labelled for AVV 02 01 08* hazardous-waste disposal.`)
    if (input.certifiedHazardousWasteTransferReceiptOnFile !== true)
      violations.push('KrWG / AVV 02 01 08*: transfer banned/expired PPP only to a certified hazardous-waste collector (Schadstoffmobil/Entsorgungsfachbetrieb) and retain the Übernahmeschein receipt >= 3 years.')
  }

  if (input.burnedOrMunicipalWasteUsed) {
    violations.push('KrWG §28: burning, burying, or placing empty PPP containers in household/municipal waste is strictly prohibited.')
  }
  if (!input.emptyContainersTripleOrPressureRinsed) {
    violations.push('PAMIRA / Gute Fachliche Praxis: empty PPP containers must be triple-rinsed or pressure-rinsed directly into the spray tank.')
  }
  if (!input.emptyContainersDrainedDriedCapsRemoved) {
    warnings.push('PAMIRA collection check: leave rinsed containers upside-down to dry with caps separated before PAMIRA drop-off.')
  }
  if (!input.disposedViaPamiraOrLicensedCollector) {
    violations.push('KrWG / PAMIRA: return clean rinsed PPP containers via PAMIRA or a licensed agricultural packaging collector.')
  }

  if (input.rinsateHandling === 'yard_drain_or_ditch_discharge' || input.rinsateHandling === 'unrinsed_dumping') {
    violations.push('WHG §§ 32, 48: discharging sprayer rinsate onto yard surfaces, storm drains, or ditches is an unlawful point-source water-pollution offence.')
  }
  else if (input.rinsateHandling === 'in_field_1_to_10_dilution_on_treated_crop') {
    requireFacts('the rinsate goes onto the treated crop', { inFieldRinsateExceedsLabelMaxRate: input.inFieldRinsateExceedsLabelMaxRate })
    if (input.inFieldRinsateExceedsLabelMaxRate)
      violations.push('PflSchG §12 / Gute Fachliche Praxis: in-field 1:10 diluted rinsate must never exceed the product maximum authorised label dose on the treated crop.')
  }

  const core = {
    standard: 'DE-KrWG-AVV-020108-PAMIRA-WHG-v1' as const,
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
