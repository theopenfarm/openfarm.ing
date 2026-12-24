import { canonicalJson, sha256Hex } from './privacy'

/**
 * GDPR Art. 5(1)(c) Data Minimization, Art. 5(1)(e) Storage Limitation, Art. 4(5)
 * Pseudonymization & WP216 / EDPB Anonymization Strength Auditor for Farm
 * Datasets, Telemetry Exports, and ML Training Sets.
 */

export const DATASET_PURPOSES = ['analytics_or_ml_training', 'cooperative_benchmark', 'agronomy_operational', 'statutory_compliance_archive'] as const
export type DatasetPurpose = typeof DATASET_PURPOSES[number]

const DIRECT_PII_PATTERNS = [
  /email/i,
  /phone|mobile|tel/i,
  /iban|bic|bank/i,
  /license[_-]?plate|kennzeichen/i,
  /home[_-]?address|street/i,
  /full[_-]?name|first[_-]?name|last[_-]?name/i,
  /ip[_-]?address|raw[_-]?ip/i,
  /face|biometric|fingerprint/i,
]

export interface GdprMinimizationInput {
  datasetName: string
  purpose: DatasetPurpose
  /** Field names contained in the dataset/export. */
  fieldNames: string[]
  /** True if dataset contains images/video that could include identifiable bystanders or vehicles. */
  containsOpticalImagery: boolean
  bystanderFaceAndPlateBlurringApplied?: boolean
  exifMetadataStripped?: boolean
  /** True if dataset includes GDPR Art. 9 special-category data (health, biometrics, union membership). */
  containsSpecialCategoryArt9: boolean
  /** Pseudonymization or k-anonymity applied (Art. 4(5) / WP216). */
  pseudonymizationKeySeparated: boolean
  kAnonymityMinGroupSize?: number
  /** Planned retention period in days (0 = indefinite, which fails Art. 5(1)(e) unless legally mandated). */
  retentionDays: number
  statutoryRetentionBasis?: string
}

export interface GdprMinimizationVerdict {
  standard: 'GDPR-Art5-Minimization-WP216-v1'
  compliant: boolean
  anonymizationClass: 'anonymized_wp216' | 'pseudonymized_art4_5' | 'identifiable_personal_data'
  flaggedPiiFields: string[]
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateGdprMinimization(input: GdprMinimizationInput): GdprMinimizationVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'GDPR Art. 5(1)(c) (Data Minimization) & Art. 5(1)(e) (Storage Limitation)',
    'GDPR Art. 4(5) (Pseudonymization) & Art. 25 (Privacy by Design)',
    'WP216 / EDPB Anonymization Criteria (Singling Out, Linkability, Inference)',
  ]

  const flaggedPiiFields = input.fieldNames.filter(f => DIRECT_PII_PATTERNS.some(re => re.test(f)))

  if ((input.purpose === 'analytics_or_ml_training' || input.purpose === 'cooperative_benchmark') && flaggedPiiFields.length > 0) {
    violations.push(`GDPR Art. 5(1)(c): direct personal identifiers [${flaggedPiiFields.join(', ')}] must be stripped before ${input.purpose} processing.`)
  }

  if (input.containsSpecialCategoryArt9 && input.purpose !== 'statutory_compliance_archive') {
    violations.push('GDPR Art. 9(1): special-category personal data (biometrics, health, etc.) is prohibited in analytics, benchmarks, or operational telemetry without explicit Art. 9(2) legal ground.')
  }

  if (input.containsOpticalImagery) {
    if (input.exifMetadataStripped !== true)
      violations.push('GDPR Art. 25: strip EXIF/XMP/IPTC GPS and device metadata from optical imagery datasets.')
    if (input.bystanderFaceAndPlateBlurringApplied !== true)
      violations.push('GDPR Art. 5(1)(c) & Art. 25: blur incidental bystander faces and vehicle licence plates before storing or sharing optical imagery.')
  }

  if (input.purpose === 'cooperative_benchmark' && (input.kAnonymityMinGroupSize ?? 0) < 5) {
    violations.push(`WP216 / singling-out guard: cooperative benchmarks require k-anonymity >= 5 distinct holdings (declared: ${input.kAnonymityMinGroupSize ?? 0}).`)
  }

  if (input.retentionDays <= 0) {
    violations.push('GDPR Art. 5(1)(e): indefinite retention (0 days) is prohibited; define a finite retention TTL or statutory deletion rule.')
  }
  else if (input.retentionDays > 1096 && !String(input.statutoryRetentionBasis ?? '').trim()) {
    warnings.push(`Retention (${input.retentionDays} days > 3 years) exceeds routine operational need; cite a statutory basis (e.g. DüV 7 yr, TAMG 5 yr) or shorten TTL.`)
  }

  const anonymizationClass: GdprMinimizationVerdict['anonymizationClass'] = flaggedPiiFields.length === 0
    && !input.containsSpecialCategoryArt9
    && (!input.containsOpticalImagery || (input.bystanderFaceAndPlateBlurringApplied === true && input.exifMetadataStripped === true))
    && (input.kAnonymityMinGroupSize ?? 0) >= 5
    ? 'anonymized_wp216'
    : input.pseudonymizationKeySeparated && flaggedPiiFields.length === 0
      ? 'pseudonymized_art4_5'
      : 'identifiable_personal_data'

  const core = {
    standard: 'GDPR-Art5-Minimization-WP216-v1' as const,
    datasetName: input.datasetName.trim().slice(0, 120),
    purpose: input.purpose,
    compliant: violations.length === 0,
    anonymizationClass,
    flaggedPiiFields,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    auditSha256: sha256Hex(canonicalJson(core)),
  }
}
