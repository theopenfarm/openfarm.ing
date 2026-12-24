import { canonicalJson, sha256Hex } from './privacy'

/**
 * German TDDDG §25 (ePrivacy Directive Art. 5(3)) Terminal-Equipment Storage &
 * Cookie Consent Gate plus GDPR Art. 13/14 Privacy Notice Completeness Auditor.
 */

export interface TdddgCookieAndNoticeInput {
  surfaceName: string
  /** Non-essential cookies, analytics scripts, or third-party CDN/map embeds loaded before opt-in. */
  nonEssentialStorageOrThirdPartyLoadedBeforeConsent: boolean
  /** True when only strictly necessary cookies (session, CSRF, locale) are used without consent. */
  onlyStrictlyNecessaryWithoutConsent: boolean
  /** If consent banner is shown: Layer 1 offers an equally prominent "Reject All" option (no dark patterns). */
  consentBannerShown: boolean
  layer1EqualRejectButtonPresent?: boolean
  /** GDPR Art. 13 / Art. 14 privacy notice mandatory disclosures. */
  controllerIdentityAndDpoDisclosed: boolean
  allPurposesAndArt6BasesDisclosed: boolean
  recipientsAndChapterVTransfersDisclosed: boolean
  retentionPeriodsDisclosed: boolean
  allEightRightsAndArt77ComplaintDisclosed: boolean
  /** True when personal data is obtained indirectly (e.g. neighbour/contractor contact from third party). */
  indirectCollectionArt14Present: boolean
  art14NoticeProvidedWithin30Days?: boolean
}

export interface TdddgCookieAndNoticeVerdict {
  standard: 'DE-TDDDG-25-GDPR-Art13-14-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateTdddgAndPrivacyNotice(input: TdddgCookieAndNoticeInput): TdddgCookieAndNoticeVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'German TDDDG §25(1)-(2) & EU ePrivacy Directive 2002/58/EC Art. 5(3) (Terminal Storage & Cookie Consent)',
    'GDPR Art. 13 (Direct Collection Notice) & Art. 14 (Indirect Collection 30-Day Source Disclosure)',
  ]

  if (input.nonEssentialStorageOrThirdPartyLoadedBeforeConsent) {
    violations.push('TDDDG §25(1): non-essential cookies, analytics, or third-party assets (CDN fonts/maps transmitting IP) must never load before explicit user opt-in.')
  }
  if (!input.onlyStrictlyNecessaryWithoutConsent && !input.consentBannerShown) {
    violations.push('TDDDG §25(1)-(2): non-essential terminal storage requires an informed opt-in consent mechanism.')
  }
  if (input.consentBannerShown && input.layer1EqualRejectButtonPresent !== true) {
    violations.push('TDDDG §25 / DSK guidance: consent banners must provide an equally prominent Layer 1 "Reject All" button alongside "Accept All" without dark patterns.')
  }

  if (!input.controllerIdentityAndDpoDisclosed)
    violations.push('GDPR Art. 13(1)(a)-(b): privacy notice must disclose controller identity, address, and DPO contact details.')
  if (!input.allPurposesAndArt6BasesDisclosed)
    violations.push('GDPR Art. 13(1)(c)-(d): privacy notice must state every processing purpose and its specific Art. 6(1) legal basis.')
  if (!input.recipientsAndChapterVTransfersDisclosed)
    violations.push('GDPR Art. 13(1)(e)-(f): privacy notice must list recipient categories and any Chapter V third-country transfer safeguards.')
  if (!input.retentionPeriodsDisclosed)
    violations.push('GDPR Art. 13(2)(a): privacy notice must specify retention periods or statutory retention criteria.')
  if (!input.allEightRightsAndArt77ComplaintDisclosed)
    violations.push('GDPR Art. 13(2)(b)-(d): privacy notice must inform subjects of Art. 15-22 rights, consent withdrawal, and Art. 77 right to complain to a supervisory authority.')
  if (input.indirectCollectionArt14Present && input.art14NoticeProvidedWithin30Days !== true)
    violations.push('GDPR Art. 14(3)(a): personal data obtained indirectly (e.g. third-party contractor/neighbour details) requires source disclosure within 1 month (at latest upon first contact).')

  const core = {
    standard: 'DE-TDDDG-25-GDPR-Art13-14-v1' as const,
    surfaceName: input.surfaceName.trim().slice(0, 120),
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
