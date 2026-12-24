import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German Bee Disease Ordinance (BienSeuchV §§ 1a, 5, 11, 15), Animal Health Act
 * (TierGesG §4), TAMG Authorised Varroa Treatments & Migratory Beekeeping Gate.
 */

export interface BeekeepingComplianceInput {
  apiaryName: string
  /** BienSeuchV §1a: colonies registered with local Veterinäramt & Tierseuchenkasse. */
  registeredWithVeterinaeramtAndTsk: boolean
  /** True when moving colonies across district boundaries (Wanderimkerei). */
  migratoryRelocationPlanned: boolean
  /** BienSeuchV §5: official AFB health certificate (Gesundheitszeugnis, valid <= 9 months). */
  afbHealthCertificateMonthsOld?: number
  /** BienSeuchV §11: apiary or destination lies inside an active American Foulbrood Sperrbezirk. */
  insideActiveAfbRestrictedZone: boolean
  veterinaryMovementExemptionRef?: string
  /** BienSeuchV §15 & TAMG: annual Varroa treatment completed with authorised veterinary product only. */
  annualVarroaTreatmentCompleted: boolean
  onlyAuthorisedVarroaTreatmentsUsed: boolean
  /** TierGesG §4: suspected notifiable bee disease (AFB, Small Hive Beetle, Tropilaelaps). */
  notifiableBeeDiseaseSuspected: boolean
  veterinaeramtNotifiedImmediately?: boolean
}

export interface BeekeepingComplianceVerdict {
  standard: 'DE-BienSeuchV-TierGesG-TAMG-Apiary-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateBeekeepingCompliance(input: BeekeepingComplianceInput): BeekeepingComplianceVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'German BienSeuchV §§ 1a, 5, 11, 15 (Apiary Registration, AFB Health Certificate, Sperrbezirk & Varroa Duty)',
    'German TierGesG §4 (Immediate Notification of Notifiable Bee Diseases)',
    'German TAMG / Reg. (EU) 2019/6 (Authorised Veterinary Varroa Treatments Only)',
  ]

  if (!input.registeredWithVeterinaeramtAndTsk)
    violations.push('BienSeuchV §1a: every apiary location and colony count must be registered with the competent Veterinäramt and Tierseuchenkasse.')
  if (input.notifiableBeeDiseaseSuspected && input.veterinaeramtNotifiedImmediately !== true)
    violations.push('TierGesG §4: suspected American Foulbrood (AFB), Small Hive Beetle, or Tropilaelaps must be reported immediately to the Veterinäramt; halt all colony/comb movements.')
  if (input.insideActiveAfbRestrictedZone && input.migratoryRelocationPlanned && !String(input.veterinaryMovementExemptionRef ?? '').trim())
    violations.push('BienSeuchV §11: moving bee colonies into or out of an active American Foulbrood Sperrbezirk is strictly prohibited without written Veterinäramt authorisation.')
  if (input.migratoryRelocationPlanned) {
    if (input.afbHealthCertificateMonthsOld === undefined || input.afbHealthCertificateMonthsOld > 9)
      violations.push(`BienSeuchV §5: migratory beekeeping (Wanderimkerei) requires an official AFB Gesundheitszeugnis not older than 9 months (recorded: ${input.afbHealthCertificateMonthsOld ?? 'none'} mo).`)
  }
  if (!input.annualVarroaTreatmentCompleted)
    violations.push('BienSeuchV §15: annual Varroa destructor mite treatment is mandatory for all managed honeybee colonies in Germany.')
  if (!input.onlyAuthorisedVarroaTreatmentsUsed)
    violations.push('TAMG / HonigV: unapproved miticides or chemical acaricides are strictly prohibited and contaminate honey and beeswax.')

  const core = {
    standard: 'DE-BienSeuchV-TierGesG-TAMG-Apiary-v1' as const,
    apiaryName: input.apiaryName.trim().slice(0, 120),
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
