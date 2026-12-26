import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EU Plant Health Regulation (Reg. (EU) 2016/2031 Art. 14, 69, 79-85 Plant
 * Passport & Quarantine Pests), German SaatG / SortG §10a Certified & Farm-Saved
 * Seed (Nachbau), and BNatSchG §40 Native-Origin Biological Control Release Gate.
 */

export interface SeedAndBiocontrolInput {
  lotOrBatchName: string
  /** True when moving/planting regulated plant material (seed potatoes, vines, fruit trees, transplants). */
  isRegulatedPlantMaterial: boolean
  euPlantPassportVerifiedAndArchived3Yr?: boolean
  /** True when a Union quarantine pest is suspected (e.g. Xylella, Ralstonia, Popillia japonica, Diabrotica). */
  quarantinePestSuspected: boolean
  pflanzenschutzdienstNotifiedAndQuarantined?: boolean
  /** Farm-saved seed (Nachbau) checks under German SortG §10a. */
  isFarmSavedSeedNachbau: boolean
  isProtectedHybridVariety?: boolean
  nachbauDeclarationFiled?: boolean
  /** Biological control release (e.g. drone-dropped Trichogramma / beneficial insects). */
  releasesBiologicalControlAgent: boolean
  agentIsIndigenousOrAuthorisedInGermany?: boolean
  bnatschgSection40PermitRef?: string
}

export interface SeedAndBiocontrolVerdict {
  standard: 'EU-2016-2031-DE-SaatG-BNatSchG-40-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateSeedAndBiocontrolCompliance(input: SeedAndBiocontrolInput): SeedAndBiocontrolVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Regulation (EU) 2016/2031 Art. 14, 69, 79-85 (EU Plant Passport 3-Year Retention & Quarantine Pest Reporting)',
    'German SaatG & SortG §10a (Certified Seed & Farm-Saved Seed / Nachbau Rules)',
    'German BNatSchG §40 (Prohibition of Releasing Non-Native Biological Control Organisms Without Permit)',
  ]

  if (input.isRegulatedPlantMaterial && input.euPlantPassportVerifiedAndArchived3Yr !== true) {
    violations.push('Reg. (EU) 2016/2031 Art. 69/79: regulated planting material requires a valid EU Plant Passport (A-D codes) archived for at least 3 years.')
  }
  if (input.quarantinePestSuspected && input.pflanzenschutzdienstNotifiedAndQuarantined !== true) {
    violations.push('Reg. (EU) 2016/2031 Art. 14: suspected Union quarantine pest triggers immediate mandatory notification to Pflanzenschutzdienst and parcel/lot movement halt.')
  }
  if (input.isFarmSavedSeedNachbau) {
    requireFacts('the seed is farm-saved', { isProtectedHybridVariety: input.isProtectedHybridVariety })
    if (input.isProtectedHybridVariety)
      violations.push('German SortG §10a(2): farm-saved seed (Nachbau) propagation of protected hybrid varieties is unlawful without breeder licence.')
    if (input.nachbauDeclarationFiled !== true)
      warnings.push('German SortG §10a: verify whether holding exceeds the small-farmer exemption and file annual Nachbau fee declaration with STV.')
  }
  if (input.releasesBiologicalControlAgent && input.agentIsIndigenousOrAuthorisedInGermany !== true && !String(input.bnatschgSection40PermitRef ?? '').trim()) {
    violations.push('German BNatSchG §40(1): releasing non-indigenous biological control agents in the open landscape is prohibited without a state nature-conservation permit.')
  }

  const core = {
    standard: 'EU-2016-2031-DE-SaatG-BNatSchG-40-v1' as const,
    lotOrBatchName: input.lotOrBatchName.trim().slice(0, 120),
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
