import { canonicalJson, sha256Hex } from './privacy'

/**
 * GDPR Art. 32 Technical & Organisational Measures (TOMs) Readiness &
 * GDPR Art. 26 Joint Controllership Auditor (for Maschinenring / Machinery Rings,
 * Shared Kitzrettung Volunteer Portals, and Cooperative Advisory Networks).
 */

export interface GdprTomsAndArt26Input {
  systemOrArrangementName: string
  /** Art. 32(1)(a)-(d) technical and organisational controls. */
  encryptionAtRestVerified: boolean
  tls13InTransitVerified: boolean
  mfaOrPasskeyOnPrivilegedAccounts: boolean
  rbacLeastPrivilegeScoped: boolean
  daysSinceLastBackupRestoreTest: number
  criticalPatchSlaDays: number
  daysSinceLastSecurityOrResilienceAudit: number
  /** True when two or more holdings/organisations jointly determine purposes & means (GDPR Art. 26). */
  isJointControllership: boolean
  art26ArrangementSigned?: boolean
  art26EssenceMadeAvailableToSubjects?: boolean
  singleDsarContactPointDesignated?: boolean
}

export interface GdprTomsAndArt26Verdict {
  standard: 'GDPR-Art32-TOMs-Art26-JointController-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateGdprTomsAndArt26(input: GdprTomsAndArt26Input): GdprTomsAndArt26Verdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'GDPR Art. 32(1)(a)-(d) (Encryption, Confidentiality, Integrity, Availability & Regular Testing of TOMs)',
    'GDPR Art. 26(1)-(3) (Joint Controllership Arrangement, Transparency of Essence & Subject Rights)',
  ]

  if (!input.encryptionAtRestVerified)
    violations.push('GDPR Art. 32(1)(a): enable encryption at rest for holding databases, media clips, and off-site backups.')
  if (!input.tls13InTransitVerified)
    violations.push('GDPR Art. 32(1)(a): enforce modern TLS (1.2+/1.3) for all telemetry, API, and console transport.')
  if (!input.mfaOrPasskeyOnPrivilegedAccounts)
    violations.push('GDPR Art. 32(1)(b): privileged holding/admin accounts require MFA (TOTP) or WebAuthn passkeys.')
  if (!input.rbacLeastPrivilegeScoped)
    violations.push('GDPR Art. 32(1)(b): enforce tenant-scoped least-privilege RBAC (FarmScope) across all holding routes.')
  if (!Number.isFinite(input.daysSinceLastBackupRestoreTest) || input.daysSinceLastBackupRestoreTest > 90)
    violations.push(`GDPR Art. 32(1)(c)/(d): backup restore verification (${input.daysSinceLastBackupRestoreTest} d) exceeds the 90-day resilience testing cadence.`)
  if (!Number.isFinite(input.criticalPatchSlaDays) || input.criticalPatchSlaDays > 14)
    violations.push(`GDPR Art. 32(1)(b): critical security vulnerability patching SLA (${input.criticalPatchSlaDays} d) exceeds 14 days.`)
  if (!Number.isFinite(input.daysSinceLastSecurityOrResilienceAudit) || input.daysSinceLastSecurityOrResilienceAudit > 365)
    warnings.push(`GDPR Art. 32(1)(d): annual security and resilience review is overdue (${input.daysSinceLastSecurityOrResilienceAudit} days since last audit).`)

  if (input.isJointControllership) {
    if (input.art26ArrangementSigned !== true)
      violations.push('GDPR Art. 26(1): joint controllers (e.g. machinery ring, shared Kitzrettung portal, cooperative) must execute a transparent written Art. 26 allocation agreement.')
    if (input.art26EssenceMadeAvailableToSubjects !== true)
      violations.push('GDPR Art. 26(2): the essence of the joint-controllership arrangement must be made available to affected data subjects.')
    if (input.singleDsarContactPointDesignated !== true)
      warnings.push('GDPR Art. 26(1)/(3): designate a primary DSAR contact point while remembering subjects may exercise rights against any joint controller.')
  }

  const core = {
    standard: 'GDPR-Art32-TOMs-Art26-JointController-v1' as const,
    systemOrArrangementName: input.systemOrArrangementName.trim().slice(0, 120),
    compliant: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    auditSha256: sha256Hex(canonicalJson(core)),
  }
}
