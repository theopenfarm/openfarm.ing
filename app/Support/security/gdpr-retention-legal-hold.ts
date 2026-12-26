import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from './privacy'

/**
 * GDPR Art. 5(1)(e) Storage Limitation, Art. 17(3)(b)/(e) Statutory Override &
 * Legal-Hold Proportionality vs. German AO §147 / GoBD / PflSchG / DüV / TAMG / BDSG §4
 * Retention Conflict Resolver.
 */

export const RETENTION_RECORD_CLASSES = [
  'perimeter_cctv_clip',
  'spray_journal_pflschg',
  'fertiliser_duev',
  'veterinary_tamg',
  'tax_invoice_gobd_ao147',
  'employee_hr_application',
] as const
export type RetentionRecordClass = typeof RETENTION_RECORD_CLASSES[number]

export interface RetentionLegalHoldInput {
  recordClass: RetentionRecordClass
  configuredRetentionDays: number
  /** True when a Legal Hold (GDPR Art. 17(3)(e)) is active on the record. */
  legalHoldActive: boolean
  legalHoldCaseRef?: string
  /** True when the underlying police/insurance/court proceeding has already closed. Required under a legal hold. */
  underlyingProceedingClosed?: boolean
  /** True when an Art. 17 erasure request has been received for this subject. */
  erasureRequestReceived: boolean
  /** True when non-essential direct identifiers are restricted/pseudonymised during statutory hold. */
  restrictedToArchiveOnlyDuringOverride: boolean
}

export interface RetentionLegalHoldVerdict {
  standard: 'GDPR-Art5-Art17-AO147-BDSG4-Retention-v1'
  compliant: boolean
  recommendedAction: 'retain_statutory_restricted' | 'preserve_legal_hold' | 'purge_now' | 'adjust_retention_config'
  statutoryMinDays: number
  statutoryMaxRoutineDays: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

const RETENTION_BOUNDS: Record<RetentionRecordClass, { minDays: number, maxRoutineDays: number, basis: string }> = {
  perimeter_cctv_clip: { minDays: 0, maxRoutineDays: 7, basis: 'BDSG §4 / DSK Guidance (72 h default, max 7 d routine)' },
  spray_journal_pflschg: { minDays: 1096, maxRoutineDays: 3653, basis: 'PflSchG §11 / Reg. (EC) 1107/2009 (3 yr after year-end)' },
  fertiliser_duev: { minDays: 2557, maxRoutineDays: 3653, basis: 'DüV §10(4) (7 yr after year-end)' },
  veterinary_tamg: { minDays: 1827, maxRoutineDays: 3653, basis: 'TAMG / Reg. (EU) 2019/6 Art. 108(5) (5 yr)' },
  tax_invoice_gobd_ao147: { minDays: 2922, maxRoutineDays: 3653, basis: 'German AO §147 / HGB §257 / GoBD (8-10 yr fiscal archive)' },
  employee_hr_application: { minDays: 0, maxRoutineDays: 180, basis: 'GDPR Art. 5(1)(e) / AGG §15 (max 6 months for rejected applicants)' },
}

export function evaluateRetentionAndLegalHold(input: RetentionLegalHoldInput): RetentionLegalHoldVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const bounds = RETENTION_BOUNDS[input.recordClass]
  const legalReferences = [
    'GDPR Art. 5(1)(e) (Storage Limitation) & Art. 17(3)(b)/(e) (Statutory Retention & Legal-Claim Overrides)',
    bounds.basis,
  ]

  if (input.configuredRetentionDays < bounds.minDays) {
    violations.push(`Premature deletion risk: configured retention (${input.configuredRetentionDays} d) is below the ${bounds.minDays}-day statutory minimum (${bounds.basis}).`)
  }
  if (!input.legalHoldActive && input.configuredRetentionDays > bounds.maxRoutineDays) {
    violations.push(`GDPR Art. 5(1)(e) over-retention: configured retention (${input.configuredRetentionDays} d) exceeds the ${bounds.maxRoutineDays}-day routine ceiling (${bounds.basis}).`)
  }

  if (input.legalHoldActive) {
    requireFacts('a legal hold only lasts as long as its proceeding', { underlyingProceedingClosed: input.underlyingProceedingClosed })
    if (!String(input.legalHoldCaseRef ?? '').trim())
      violations.push('GDPR Art. 17(3)(e): an active Legal Hold requires a documented police, insurer, or legal case reference.')
    if (input.underlyingProceedingClosed)
      violations.push('GDPR Art. 5(1)(e) / Legal-Hold proportionality: underlying legal/insurance proceeding is closed; release Legal Hold and purge expired records immediately.')
  }

  if (input.erasureRequestReceived && bounds.minDays > 0 && !input.restrictedToArchiveOnlyDuringOverride) {
    violations.push('GDPR Art. 17(3)(b) & Art. 18: records retained solely under a statutory override after an erasure request must be locked to read-only compliance archive (no operational/marketing reuse).')
  }

  const recommendedAction: RetentionLegalHoldVerdict['recommendedAction'] = input.legalHoldActive && !input.underlyingProceedingClosed && Boolean(String(input.legalHoldCaseRef ?? '').trim())
    ? 'preserve_legal_hold'
    : input.erasureRequestReceived && bounds.minDays === 0
      ? 'purge_now'
      : input.erasureRequestReceived && bounds.minDays > 0
        ? 'retain_statutory_restricted'
        : violations.length > 0
          ? 'adjust_retention_config'
          : 'retain_statutory_restricted'

  const core = {
    standard: 'GDPR-Art5-Art17-AO147-BDSG4-Retention-v1' as const,
    recordClass: input.recordClass,
    compliant: violations.length === 0,
    recommendedAction,
    statutoryMinDays: bounds.minDays,
    statutoryMaxRoutineDays: bounds.maxRoutineDays,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    auditSha256: sha256Hex(canonicalJson(core)),
  }
}
