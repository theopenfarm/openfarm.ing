import { canonicalJson, sha256Hex } from './privacy'

/**
 * EU Data Act (Reg. (EU) 2023/2854, Enforceable Since 12 September 2025) x GDPR
 * Connected Agricultural Machinery, Drone & IoT Telemetry Data-Access, Third-Party
 * Portability & Cloud-Switching Auditor (Art. 3, 4, 5, 11, 23-29).
 */

export interface EuDataActAuditInput {
  deviceOrServiceName: string
  /** Art. 3(1): raw and pre-processed telemetry accessible to the farmer by design in open machine-readable format. */
  machineReadableAccessByDesign: boolean
  /** Art. 4(1): farmer accesses own connected-machinery data free of charge without lock-in. */
  freeUserAccessProvided: boolean
  /** Art. 4(12): when telemetry includes personal data (operator IDs), GDPR Art. 6 legal basis verified. */
  containsPersonalData: boolean
  gdprArt6BasisVerifiedForMixedData?: boolean
  /** Art. 5(1): farmer can direct telemetry to an independent third party (FMIS, repair shop, agronomist). */
  thirdPartyPortabilityEnabled: boolean
  /** Art. 23-29: cloud/FMIS switching notice <= 60 days, transition <= 30 days, and zero lock-in fees from 12 Jan 2027. */
  cloudSwitchingNoticeDays: number
  cloudSwitchingTransitionDays: number
  switchingExitFeeCharged: boolean
  evaluatedAtIso?: string
}

export interface EuDataActAuditVerdict {
  standard: 'EU-Data-Act-2023-2854-GDPR-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateEuDataActCompliance(input: EuDataActAuditInput): EuDataActAuditVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'EU Data Act (Reg. (EU) 2023/2854) Art. 3 & Art. 4 (User Access by Design & GDPR Art. 4(12) Primacy)',
    'EU Data Act Art. 5 (Right to Share Connected-Machinery Data With Independent Third Parties)',
    'EU Data Act Art. 23-29 (Cloud Switching Notice <= 60 d, Transition <= 30 d & Zero Switching Fees From 12 Jan 2027)',
  ]

  if (!input.machineReadableAccessByDesign)
    violations.push('EU Data Act Art. 3(1): connected agricultural machinery, drones, and sensors must expose raw/pre-processed data in open machine-readable formats by design.')
  if (!input.freeUserAccessProvided)
    violations.push('EU Data Act Art. 4(1): data holders must provide the farmer/user access to generated machinery telemetry free of charge.')
  if (input.containsPersonalData && input.gdprArt6BasisVerifiedForMixedData !== true)
    violations.push('EU Data Act Art. 4(12) & GDPR Art. 6: when machinery data is mixed with identifiable operator personal data, GDPR legal-basis rules prevail and must be verified.')
  if (!input.thirdPartyPortabilityEnabled)
    violations.push('EU Data Act Art. 5(1): farmers have the statutory right to share connected-machine data with independent repairers, agronomists, or FMIS platforms.')
  if (input.cloudSwitchingNoticeDays > 60)
    violations.push(`EU Data Act Art. 25(2)(d): cloud switching maximum notice period (${input.cloudSwitchingNoticeDays} d) exceeds the 2-month (60-day) statutory cap.`)
  if (input.cloudSwitchingTransitionDays > 30)
    violations.push(`EU Data Act Art. 25(2)(a): cloud switching transition period (${input.cloudSwitchingTransitionDays} d) exceeds the 30-day statutory cap.`)

  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()
  const zeroFeeCutoffMs = Date.parse('2027-01-12T00:00:00Z')
  if (input.switchingExitFeeCharged) {
    if (Number.isFinite(nowMs) && nowMs >= zeroFeeCutoffMs)
      violations.push('EU Data Act Art. 29(1): cloud switching and data egress fees are completely abolished from 12 January 2027.')
    else
      warnings.push('EU Data Act Art. 29(2): switching charges are limited to direct costs until 11 Jan 2027 and prohibited from 12 Jan 2027.')
  }

  const core = {
    standard: 'EU-Data-Act-2023-2854-GDPR-v1' as const,
    deviceOrServiceName: input.deviceOrServiceName.trim().slice(0, 120),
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
