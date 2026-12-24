import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Plant-Protection Product Authorisation, Indication Match (PflSchG §12(1)/(5)),
 * Revocation Use-Up Grace Period (Reg. (EC) 1107/2009 Art. 46), Emergency Derogation
 * (Art. 53), Parallel Trade GP-Number (PflSchG §46), Individual Off-Label Permit
 * (PflSchG §22(2)), and EU Organic Farming Compatibility (Reg. (EU) 2018/848 & 2021/1165).
 */

export interface PppAuthorisationInput {
  productName: string
  bvlRegistrationNumber: string
  /** True when the product is a parallel import (requires BVL GP-number under PflSchG §46). */
  isParallelImport: boolean
  parallelImportGpNumber?: string
  /** Exact crop + target pest indication matches current BVL authorisation (Indikationszulassung). */
  indicationMatchesCropAndPest: boolean
  /** PflSchG §22(2) written individual off-label permit reference if indication does not match. */
  section22PermitRef?: string
  /** Reg. (EC) 1107/2009 Art. 53 120-day emergency derogation reference & expiry if used. */
  art53EmergencyPermitRef?: string
  art53ExpiresAtIso?: string
  /** Product authorisation status in BVL database. */
  authorisationStatus: 'active' | 'grace_period_aufbrauchfrist' | 'revoked_immediate_hazard' | 'expired'
  /** End date of statutory Aufbrauchfrist (max 12 months after revocation under Art. 46). */
  useUpGraceEndsAtIso?: string
  /** True when the holding or parcel is certified EU organic (Reg. (EU) 2018/848). */
  organicCertifiedParcel: boolean
  /** True when active substance is explicitly listed in Reg. (EU) 2021/1165 Annex I for organic farming. */
  listedInEuOrganicAnnexI?: boolean
  /** Buffer distance (m) to adjacent certified organic neighbour parcel if spraying conventional PPP. */
  distanceToAdjacentOrganicParcelM?: number
  plannedApplicationDateIso: string
}

export interface PppAuthorisationVerdict {
  standard: 'DE-PflSchG-12-22-46-EC1107-2009-EU2018-848-v1'
  permitted: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluatePppAuthorisation(input: PppAuthorisationInput): PppAuthorisationVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'PflSchG §12(1)/(5) (Authorised Product & Indikationszulassung Crop/Target Match)',
    'Reg. (EC) 1107/2009 Art. 46 (Grace Periods / Aufbrauchfrist) & Art. 53 (120-Day Emergency Authorisation)',
    'PflSchG §22(2) (Individual Off-Label Permit) & §46 (BVL GP-Number for Parallel Trade)',
    'Reg. (EU) 2018/848 & Implementing Reg. (EU) 2021/1165 Annex I (EU Organic Farming Inputs)',
  ]

  const planMs = Date.parse(input.plannedApplicationDateIso)
  if (!Number.isFinite(planMs)) {
    violations.push('Unreadable planned application date; PPP authorisation check failed closed.')
  }

  if (!input.bvlRegistrationNumber.trim() && !input.art53EmergencyPermitRef?.trim()) {
    violations.push('PflSchG §12(1): valid BVL registration number or Art. 53 emergency permit reference is mandatory.')
  }

  if (input.isParallelImport) {
    const gp = String(input.parallelImportGpNumber ?? '').trim().toUpperCase()
    if (!/^GP[-\s]?\d{4,}/.test(gp)) {
      violations.push('PflSchG §46: parallel-imported plant-protection products require a valid BVL GP-number on the German label.')
    }
  }

  if (input.authorisationStatus === 'revoked_immediate_hazard') {
    violations.push('Reg. (EC) 1107/2009 Art. 46 / PflSchG §12(5): immediate hazard revocation carries a 0-day use-up grace period; quarantine stock for hazardous-waste disposal.')
  }
  else if (input.authorisationStatus === 'expired') {
    if (!input.art53EmergencyPermitRef?.trim()) {
      violations.push('PflSchG §12(5): product authorisation and Aufbrauchfrist have expired; application is unlawful and stock must be disposed of.')
    }
  }
  else if (input.authorisationStatus === 'grace_period_aufbrauchfrist') {
    const graceEndMs = Date.parse(String(input.useUpGraceEndsAtIso ?? ''))
    if (!Number.isFinite(graceEndMs) || (Number.isFinite(planMs) && planMs > graceEndMs)) {
      violations.push(`Reg. (EC) 1107/2009 Art. 46: planned application exceeds the statutory Aufbrauchfrist deadline (${input.useUpGraceEndsAtIso ?? 'unset'}).`)
    }
    else {
      warnings.push(`Product is in statutory Aufbrauchfrist ending ${input.useUpGraceEndsAtIso}; do not restock and dispose of any unused remainder after deadline.`)
    }
  }

  if (input.art53EmergencyPermitRef?.trim()) {
    const expMs = Date.parse(String(input.art53ExpiresAtIso ?? ''))
    if (!Number.isFinite(expMs) || (Number.isFinite(planMs) && planMs > expMs)) {
      violations.push(`Reg. (EC) 1107/2009 Art. 53: 120-day emergency authorisation (${input.art53EmergencyPermitRef}) has expired or lacks an expiry timestamp.`)
    }
  }

  if (!input.indicationMatchesCropAndPest && !input.section22PermitRef?.trim() && !input.art53EmergencyPermitRef?.trim()) {
    violations.push('PflSchG §12(1): Indikationszulassung violation - product is not authorised for this crop/target pest combination and lacks a written PflSchG §22(2) permit.')
  }

  if (input.organicCertifiedParcel && input.listedInEuOrganicAnnexI !== true) {
    violations.push('Reg. (EU) 2018/848 & Reg. (EU) 2021/1165 Annex I: synthetic or non-listed PPP is strictly prohibited on organic-certified parcels (risk of 2-to-3-year recertification reset).')
  }

  if (!input.organicCertifiedParcel && input.distanceToAdjacentOrganicParcelM !== undefined && input.distanceToAdjacentOrganicParcelM < 10) {
    warnings.push(`Adjacent EU organic parcel is only ${input.distanceToAdjacentOrganicParcelM} m away: use >= 90% JKI drift-reduction nozzles and favourable wind direction to avoid residue contamination liability.`)
  }

  const core = {
    standard: 'DE-PflSchG-12-22-46-EC1107-2009-EU2018-848-v1' as const,
    productName: input.productName.trim().slice(0, 120),
    bvlRegistrationNumber: input.bvlRegistrationNumber.trim().slice(0, 40),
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
