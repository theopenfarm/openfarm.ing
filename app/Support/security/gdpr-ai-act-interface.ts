import { canonicalJson, sha256Hex } from './privacy'

/**
 * EU AI Act (Reg. (EU) 2024/1689) x GDPR Joint Governance Gate:
 * - Art. 5 Prohibited AI Practices (in force since 2 Feb 2025: workplace emotion
 *   recognition, untargeted facial scraping, public real-time biometric ID)
 * - Art. 6(1) & Annex I High-Risk Safety Components (autonomous agricultural
 *   machinery Reg. (EU) 2023/1230 & EASA aviation)
 * - Art. 12 Event Logging (>= 6 months), Art. 14 Human Oversight & Stop Button
 * - Art. 26(7) Prior Worker Notification, Art. 27 FRIA & Art. 50 AI Transparency
 */

export interface GdprAiActInterfaceInput {
  systemName: string
  /** Art. 5 prohibited practice flags (any true = immediate EU-wide ban). */
  workplaceEmotionRecognitionUsed: boolean
  untargetedFacialScrapingUsed: boolean
  realTimePublicBiometricIdUsed: boolean
  /** True when AI acts as a safety component in autonomous agricultural machinery or UAS (Annex I). */
  isSafetyComponentInMachineryOrUas: boolean
  /** Art. 12/14/26 high-risk deployer/provider duties. */
  automaticEventLoggingAtLeast6Months: boolean
  humanOversightAndPhysicalStopVerified: boolean
  workersNotifiedPriorToDeploymentArt26_7: boolean
  trainingDataBiasAndQualityAuditedArt10: boolean
  /** True when user interacts directly with AI copilot or synthetic media (Art. 50). */
  userFacingAiOrSyntheticMedia: boolean
  aiDisclosureLabelVisibleArt50?: boolean
}

export interface GdprAiActInterfaceVerdict {
  standard: 'EU-AI-Act-2024-1689-GDPR-Interface-v1'
  compliant: boolean
  riskTier: 'prohibited_art5' | 'high_risk_annex_i' | 'limited_transparency_art50' | 'minimal_risk'
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateGdprAiActInterface(input: GdprAiActInterfaceInput): GdprAiActInterfaceVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'EU AI Act (Reg. (EU) 2024/1689) Art. 5 (Prohibited AI Practices, Enforceable Since 2 Feb 2025)',
    'EU AI Act Art. 6(1), Annex I, Art. 10, 12, 14, 26(7) (High-Risk Safety Components, 6-Month Logs, Human Oversight, Worker Notice)',
    'EU AI Act Art. 50 (AI Interaction & Synthetic Media Transparency) & GDPR Art. 22 / Art. 35',
  ]

  const prohibited = input.workplaceEmotionRecognitionUsed || input.untargetedFacialScrapingUsed || input.realTimePublicBiometricIdUsed
  if (input.workplaceEmotionRecognitionUsed)
    violations.push('EU AI Act Art. 5(1)(f): emotion-recognition AI in the workplace is strictly prohibited across the EU since 2 Feb 2025.')
  if (input.untargetedFacialScrapingUsed)
    violations.push('EU AI Act Art. 5(1)(e): untargeted scraping of facial images from CCTV or the internet to build recognition databases is strictly prohibited.')
  if (input.realTimePublicBiometricIdUsed)
    violations.push('EU AI Act Art. 5(1)(h): real-time remote biometric identification in publicly accessible spaces is prohibited for private agricultural operators.')

  if (input.isSafetyComponentInMachineryOrUas) {
    if (!input.automaticEventLoggingAtLeast6Months)
      violations.push('EU AI Act Art. 12 & Art. 26(6): high-risk AI safety components must retain automatic decision/event logs for at least 6 months.')
    if (!input.humanOversightAndPhysicalStopVerified)
      violations.push('EU AI Act Art. 14: high-risk autonomous machinery/UAS AI requires verified human oversight with an immediate stop/override mechanism.')
    if (!input.workersNotifiedPriorToDeploymentArt26_7)
      violations.push('EU AI Act Art. 26(7) & BDSG §26: farm workers and worker representatives must be notified before deploying high-risk AI systems at the workplace.')
    if (!input.trainingDataBiasAndQualityAuditedArt10)
      violations.push('EU AI Act Art. 10: high-risk AI training and validation datasets require documented quality, representativeness, and bias governance.')
  }

  if (input.userFacingAiOrSyntheticMedia && input.aiDisclosureLabelVisibleArt50 !== true) {
    violations.push('EU AI Act Art. 50: disclose clearly when a person interacts with an AI copilot or views AI-generated synthetic media.')
  }

  const riskTier: GdprAiActInterfaceVerdict['riskTier'] = prohibited
    ? 'prohibited_art5'
    : input.isSafetyComponentInMachineryOrUas
      ? 'high_risk_annex_i'
      : input.userFacingAiOrSyntheticMedia
        ? 'limited_transparency_art50'
        : 'minimal_risk'

  const core = {
    standard: 'EU-AI-Act-2024-1689-GDPR-Interface-v1' as const,
    systemName: input.systemName.trim().slice(0, 120),
    compliant: violations.length === 0,
    riskTier,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    auditSha256: sha256Hex(canonicalJson(core)),
  }
}
