import { requireFacts } from '../assessment-refusal'
import { escapeMarkup } from '../markup'
import { canonicalJson, sha256Hex } from './privacy'

/**
 * Extended GDPR (Reg. (EU) 2016/679) & German BDSG Governance Engines:
 * 1. Art. 6(1)(f) 3-Step Legitimate Interest Assessment (LIA / Interessenabwägung)
 * 2. Art. 37-38 & German BDSG §38 Mandatory Data Protection Officer (DPO) Gate
 * 3. Art. 88 & German BDSG §26 / BetrVG §87(1) Nr. 6 Employee Privacy & Anti-Surveillance Guard
 * 4. BDSG §4(2) / GDPR Art. 13 Multi-Lingual Layered Entrance Signage Generator
 */

// ---------------------------------------------------------------------------
// 1. GDPR Art. 6(1)(f) 3-Step Legitimate Interest Assessment (LIA)
// ---------------------------------------------------------------------------

export interface GdprLiaInput {
  processingActivity: string
  /** Step 1 (Purpose): specific, real, lawful interest (e.g. diesel/RTK theft or barn fire protection). */
  legitimateInterestStated: string
  /** Step 2 (Necessity): confirmed no equally effective, less intrusive alternative exists. */
  lessIntrusiveAlternativeEvaluated: boolean
  dataMinimisationApplied: boolean
  /** Step 3 (Balancing): data subjects reasonably expect this monitoring in context. */
  withinReasonableExpectations: boolean
  /** True if monitoring captures public spaces, children, or employees continuously. */
  affectsVulnerableOrPublicPassersBy: boolean
  hardwareMasksAndShortRetentionApplied: boolean
  transparencySignagePostedArt13: boolean
  rightToObjectMechanismArt21Ready: boolean
}

export interface GdprLiaVerdict {
  standard: 'GDPR-Art6-1f-LIA-v1'
  legitimateInterestJustified: boolean
  balancingOutcome: 'interest_prevails' | 'safeguards_missing' | 'rights_override_interest'
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  liaSha256: string
}

export function evaluateGdprLia(input: GdprLiaInput): GdprLiaVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'GDPR Art. 6(1)(f) & Recital 47 (Legitimate Interest 3-Step Balancing Test)',
    'GDPR Art. 5(1)(c) (Data Minimisation), Art. 13 (Transparency), Art. 21 (Right to Object)',
    'BDSG §4 (Video Surveillance of Publicly Accessible Areas)',
  ]

  if (input.legitimateInterestStated.trim().length < 15) {
    violations.push('GDPR Art. 6(1)(f) Step 1 (Purpose): state a concrete, specific, and present legitimate interest (>= 15 chars).')
  }
  if (!input.lessIntrusiveAlternativeEvaluated || !input.dataMinimisationApplied) {
    violations.push('GDPR Art. 6(1)(f) Step 2 (Necessity): document why less intrusive measures are insufficient and enforce strict data minimisation.')
  }
  if (!input.transparencySignagePostedArt13) {
    violations.push('GDPR Art. 13 & BDSG §4(2): transparent prior notice is mandatory before relying on legitimate interest.')
  }
  if (!input.rightToObjectMechanismArt21Ready) {
    violations.push('GDPR Art. 21(1): an accessible mechanism for data subjects to object on grounds relating to their particular situation must be provided.')
  }
  if (input.affectsVulnerableOrPublicPassersBy && !input.hardwareMasksAndShortRetentionApplied) {
    violations.push('GDPR Art. 6(1)(f) Step 3 (Balancing): monitoring affecting public passers-by, employees, or vulnerable individuals requires hardware privacy masks and <= 72 h automatic retention.')
  }
  if (!input.withinReasonableExpectations) {
    violations.push('GDPR Recital 47: processing falls outside the reasonable expectations of data subjects; fundamental rights override legitimate interest unless explicit Art. 6(1)(a) consent applies.')
  }

  const balancingOutcome: GdprLiaVerdict['balancingOutcome'] = !input.withinReasonableExpectations
    ? 'rights_override_interest'
    : violations.length > 0
      ? 'safeguards_missing'
      : 'interest_prevails'

  if (input.affectsVulnerableOrPublicPassersBy && violations.length === 0) {
    warnings.push('Review this LIA annually and whenever camera angles, sensor types, or retention periods change.')
  }

  const core = {
    standard: 'GDPR-Art6-1f-LIA-v1' as const,
    processingActivity: input.processingActivity.trim().slice(0, 160),
    legitimateInterestJustified: violations.length === 0,
    balancingOutcome,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    liaSha256: sha256Hex(canonicalJson(core)),
  }
}

// ---------------------------------------------------------------------------
// 2. GDPR Art. 37-38 & German BDSG §38 Mandatory DPO Designation Gate
// ---------------------------------------------------------------------------

export interface GdprDpoCheckInput {
  /** Number of persons regularly processing personal data by automated means (BDSG §38(1) threshold = 20). */
  staffAutomatedPersonalDataCount: number
  /** True when the holding performs processing requiring a DPIA under Art. 35 (triggers BDSG §38(1) Satz 2 regardless of headcount!). */
  dpiaRequiredActivityActive: boolean
  /** True when core activities involve large-scale regular/systematic monitoring or Art. 9 data (Art. 37(1)(b)-(c)). */
  largeScaleSystematicMonitoringOrArt9: boolean
  dpoDesignated: boolean
  /** True if the nominated DPO is also the farm owner, managing director, or head of IT (conflict of interest under Art. 38(6)!). Required once one is designated. */
  dpoIsOwnerManagingDirectorOrItHead?: boolean
  dpoContactPublishedArt37_7?: boolean
  dpoNotifiedToSupervisoryAuthority?: boolean
}

export interface GdprDpoCheckVerdict {
  standard: 'GDPR-Art37-BDSG-38-DPO-v1'
  dpoLegallyMandatory: boolean
  mandatoryTriggers: string[]
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateGdprDpoDuty(input: GdprDpoCheckInput): GdprDpoCheckVerdict {
  const mandatoryTriggers: string[] = []
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'GDPR Art. 37, Art. 38 & Art. 39 (Data Protection Officer Designation & Independence)',
    'German BDSG §38(1) (20-Person Automated Processing & Mandatory-DPIA DPO Trigger)',
  ]

  if (input.staffAutomatedPersonalDataCount >= 20)
    mandatoryTriggers.push(`BDSG §38(1) Satz 1: ${input.staffAutomatedPersonalDataCount} persons (>= 20) regularly process personal data by automated means.`)
  if (input.dpiaRequiredActivityActive)
    mandatoryTriggers.push('BDSG §38(1) Satz 2: processing requiring a DPIA under Art. 35 (e.g. systematic perimeter/aerial monitoring) triggers mandatory DPO designation regardless of staff count.')
  if (input.largeScaleSystematicMonitoringOrArt9)
    mandatoryTriggers.push('GDPR Art. 37(1)(b)-(c): large-scale regular and systematic monitoring or Art. 9 special-category processing.')

  const dpoLegallyMandatory = mandatoryTriggers.length > 0
  if (dpoLegallyMandatory && !input.dpoDesignated) {
    violations.push('GDPR Art. 37 / BDSG §38(1): designation of an independent internal or external Data Protection Officer (DPO) is legally mandatory.')
  }
  if (input.dpoDesignated) {
    requireFacts('a DPO is designated', { dpoIsOwnerManagingDirectorOrItHead: input.dpoIsOwnerManagingDirectorOrItHead })
    if (input.dpoIsOwnerManagingDirectorOrItHead) {
      violations.push('GDPR Art. 38(6): the farm owner, managing director, or head of IT cannot serve as DPO due to statutory self-auditing conflict of interest.')
    }
    if (input.dpoContactPublishedArt37_7 !== true) {
      violations.push('GDPR Art. 37(7): DPO contact details must be published in the privacy notice and entrance signage.')
    }
    if (input.dpoNotifiedToSupervisoryAuthority !== true) {
      violations.push('GDPR Art. 37(7): DPO designation and contact details must be communicated to the competent state supervisory authority (Landesdatenschutzbeauftragter).')
    }
  }
  else if (!dpoLegallyMandatory) {
    warnings.push('DPO designation is not currently triggered, but the holding remains fully responsible for GDPR Art. 5(2) accountability, Art. 30 RoPA, and Art. 33 72-hour breach reporting.')
  }

  const core = {
    standard: 'GDPR-Art37-BDSG-38-DPO-v1' as const,
    dpoLegallyMandatory,
    mandatoryTriggers,
    compliant: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}

// ---------------------------------------------------------------------------
// 3. GDPR Art. 88 & German BDSG §26 Employee / Seasonal-Crew Privacy Guard
// ---------------------------------------------------------------------------

export interface EmployeePrivacyInput {
  /** True if cameras or drones monitor employee workspaces covertly without notice. */
  covertEmployeeMonitoringUsed: boolean
  /** True if GPS / lone-worker beacon / machinery telemetry is used for continuous worker performance scoring. */
  continuousLocationPerformanceProfiling: boolean
  /** Written Art. 13 / BDSG §26 employee privacy notice handed out before shift start. */
  preShiftPrivacyNoticeProvided: boolean
  /** Biometric time-clock or fingerprint gate access used without a voluntary non-biometric alternative (Art. 9 / BDSG §26(3)). */
  mandatoryBiometricClockWithoutAlternative: boolean
  /** True when the holding has an elected works council (Betriebsrat). */
  worksCouncilPresent: boolean
  worksCouncilAgreementBetrVG87Signed?: boolean
  /** Days that employee access/location logs are retained (minimize; warn > 90 days unless statutory). */
  workerLocationLogRetentionDays: number
}

export interface EmployeePrivacyVerdict {
  standard: 'GDPR-Art88-BDSG-26-Employee-Privacy-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateEmployeePrivacyCompliance(input: EmployeePrivacyInput): EmployeePrivacyVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'GDPR Art. 88 & German BDSG §26 (Employment Context Data Processing)',
    'GDPR Art. 9 & Art. 13 (Biometric Data & Employee Transparency)',
    'German BetrVG §87(1) Nr. 6 (Works Council Co-Determination on Technical Monitoring)',
  ]

  if (input.covertEmployeeMonitoringUsed) {
    violations.push('BDSG §26(1): covert video or drone monitoring of farm employees is unlawful outside documented criminal-suspicion strict-necessity investigations.')
  }
  if (input.continuousLocationPerformanceProfiling) {
    violations.push('BDSG §26(1) & GDPR Art. 5(1)(b): GPS / lone-worker dead-man telemetry must be strictly purpose-bound to occupational safety (ArbSchG) and dispatch, never continuous employee performance surveillance.')
  }
  if (!input.preShiftPrivacyNoticeProvided) {
    violations.push('GDPR Art. 13 / BDSG §26: provide written privacy information (in a language seasonal workers understand) before shift start.')
  }
  if (input.mandatoryBiometricClockWithoutAlternative) {
    violations.push('GDPR Art. 9(1) & BDSG §26(3): biometric employee identification (fingerprint/facial) requires genuinely voluntary explicit consent with a non-biometric PIN/badge alternative.')
  }
  if (input.worksCouncilPresent && input.worksCouncilAgreementBetrVG87Signed !== true) {
    violations.push('German BetrVG §87(1) Nr. 6: deploying technical systems capable of monitoring employee behaviour/performance requires prior works-council co-determination agreement (Betriebsvereinbarung).')
  }
  if (input.workerLocationLogRetentionDays > 90) {
    warnings.push(`Worker location log retention (${input.workerLocationLogRetentionDays} days > 90 days): shorten retention to what occupational safety and payroll audits strictly require (Art. 5(1)(e)).`)
  }

  const core = {
    standard: 'GDPR-Art88-BDSG-26-Employee-Privacy-v1' as const,
    compliant: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}

// ---------------------------------------------------------------------------
// 4. BDSG §4(2) / GDPR Art. 13 Multi-Lingual Layered Entrance Signage Builder
// ---------------------------------------------------------------------------

export function buildBdsgSection4Signage(input: {
  farmId: number
  controllerName: string
  dpoContactEmail: string
  retentionHours: number
  zoneDigestSha256: string
  privacyMaskCount: number
  dpiaCompletedAt: string | null
  privacyPolicyUrl: string
  locale?: 'de' | 'en' | 'nl'
  now?: Date
}) {
  const locale = input.locale ?? 'de'
  const now = input.now ?? new Date()
  const copy = locale === 'de'
    ? {
        headline: 'Hinweis zur Video- und Thermalsensor-Überwachung (Art. 13 DSGVO / §4 BDSG)',
        purpose: 'Schutz von Hofgelände, Maschinen, Diesel-/Chemielager, Brandschutz und Herdenschutz (keine Verfolgung von Personen).',
        lawfulBasis: 'Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse: Eigentums-, Brand- und Tierschutz) i. V. m. §4 BDSG.',
        retention: `Automatische Löschung nach ${input.retentionHours} Stunden (Ausnahme: gesicherte Beweisführung bei konkretem Vorfall).`,
        masks: `${input.privacyMaskCount} Hardware-Datenschutzmaske(n) blenden öffentliche Wege und Nachbargrundstücke aus.`,
        rights: 'Sie haben das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung (Art. 18), Widerspruch (Art. 21) und Beschwerde bei der zuständigen Landesdatenschutzbehörde (Art. 77 DSGVO).',
      }
    : locale === 'nl'
      ? {
          headline: 'Kennisgeving camera- en thermische beveiliging (Art. 13 AVG / BDSG §4)',
          purpose: 'Beveiliging van erf, machines, brandpreventie en veebescherming (uitsluitend observatie op afstand).',
          lawfulBasis: 'Art. 6 lid 1 sub f AVG (gerechtvaardigd belang: eigendoms-, brand- en dierenbescherming).',
          retention: `Automatische verwijdering na ${input.retentionHours} uur (behalve bij juridische bewaring na een incident).`,
          masks: `${input.privacyMaskCount} hardware-privacymasker(s) schermen openbare wegen en buren af.`,
          rights: 'U hebt recht op inzage (Art. 15), rectificatie (Art. 16), wissing (Art. 17), beperking (Art. 18), bezwaar (Art. 21) en een klacht bij de toezichthouder (Art. 77 AVG).',
        }
      : {
          headline: 'Notice of Perimeter Camera & Thermal Monitoring (GDPR Art. 13 / BDSG §4)',
          purpose: 'Protection of farm property, machinery, fire safety, and livestock welfare (observation-only standoff; no pursuit).',
          lawfulBasis: 'GDPR Art. 6(1)(f) legitimate interest (asset, fire, and animal protection) and German BDSG §4.',
          retention: `Automatic deletion after ${input.retentionHours} hours (except records frozen under Legal Hold for an incident).`,
          masks: `${input.privacyMaskCount} hardware privacy mask(s) exclude public roads, footpaths, and neighbouring properties.`,
          rights: 'You have the right of access (Art. 15), rectification (Art. 16), erasure (Art. 17), restriction (Art. 18), objection (Art. 21), and complaint to a supervisory authority (Art. 77 GDPR).',
        }

  const core = {
    standard: 'DSK-BDSG-4-Layered-Signage-v1' as const,
    locale,
    farmId: input.farmId,
    generatedAt: now.toISOString(),
    controllerName: input.controllerName,
    dpoContactEmail: input.dpoContactEmail,
    retentionHours: input.retentionHours,
    zoneDigestSha256: input.zoneDigestSha256,
    dpiaCompletedAt: input.dpiaCompletedAt,
    fullNoticeUrl: input.privacyPolicyUrl,
    ...copy,
  }

  return {
    ...core,
    signageSha256: sha256Hex(canonicalJson(core)),
  }
}

export type BdsgSection4Signage = ReturnType<typeof buildBdsgSection4Signage>

/** Render a print-ready A4 HTML entrance sign conforming to DSK BDSG §4(2) layered transparency rules. */
export function renderBdsgSection4SignageHtml(sign: BdsgSection4Signage): string {
  const labels = sign.locale === 'de'
    ? { controller: 'Verantwortlicher', dpo: 'Datenschutz / Kontakt', purpose: 'Zweck', basis: 'Rechtsgrundlage', retention: 'Speicherdauer', masks: 'Datenschutzmasken', rights: 'Betroffenenrechte', more: 'Vollständige Datenschutzhinweise', print: 'Schild drucken' }
    : sign.locale === 'nl'
      ? { controller: 'Verwerkingsverantwoordelijke', dpo: 'Privacycontact / FG', purpose: 'Doel', basis: 'Rechtsgrond', retention: 'Bewaartermijn', masks: 'Privacymaskers', rights: 'Rechten van betrokkenen', more: 'Volledige privacyverklaring', print: 'Bord afdrukken' }
      : { controller: 'Data Controller', dpo: 'Privacy / DPO Contact', purpose: 'Purpose', basis: 'Lawful Basis', retention: 'Retention Period', masks: 'Privacy Masks', rights: 'Data Subject Rights', more: 'Full Privacy Notice', print: 'Print sign' }

  const e = escapeMarkup
  return `<!doctype html>
<html lang="${e(sign.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${e(sign.headline)}</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #111; background: #fff; margin: 0; padding: 24px; }
  .sheet { max-width: 720px; margin: 0 auto; border: 4px solid #111; border-radius: 12px; padding: 28px; }
  .banner { display: flex; align-items: center; gap: 18px; border-bottom: 3px solid #111; padding-bottom: 18px; margin-bottom: 20px; }
  .icon { width: 64px; height: 64px; flex: 0 0 64px; }
  h1 { font-size: 22px; line-height: 1.25; margin: 0; }
  dl { margin: 0; display: grid; gap: 14px; }
  dt { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: #444; font-weight: 700; }
  dd { margin: 3px 0 0; font-size: 15px; line-height: 1.45; }
  .foot { margin-top: 22px; padding-top: 14px; border-top: 1px solid #bbb; font-size: 11px; color: #444; font-family: ui-monospace, SFMono-Regular, monospace; word-break: break-all; }
  .print-btn { margin-bottom: 16px; padding: 8px 14px; font-size: 14px; border: 1px solid #111; background: #fff; border-radius: 6px; cursor: pointer; }
  @media print { body { padding: 0; } .no-print { display: none; } }
</style>
</head>
<body>
  <div class="no-print" style="max-width:720px;margin:0 auto;">
    <button class="print-btn" onclick="window.print()">${e(labels.print)}</button>
  </div>
  <main class="sheet">
    <header class="banner">
      <svg class="icon" viewBox="0 0 64 64" aria-hidden="true">
        <rect x="4" y="14" width="38" height="36" rx="6" fill="none" stroke="#111" stroke-width="4"/>
        <polygon points="42,26 60,16 60,48 42,38" fill="none" stroke="#111" stroke-width="4" stroke-linejoin="round"/>
        <circle cx="23" cy="32" r="8" fill="#111"/>
      </svg>
      <h1>${e(sign.headline)}</h1>
    </header>
    <dl>
      <div><dt>${e(labels.controller)}</dt><dd>${e(sign.controllerName)}</dd></div>
      <div><dt>${e(labels.dpo)}</dt><dd>${e(sign.dpoContactEmail)}</dd></div>
      <div><dt>${e(labels.purpose)}</dt><dd>${e(sign.purpose)}</dd></div>
      <div><dt>${e(labels.basis)}</dt><dd>${e(sign.lawfulBasis)}</dd></div>
      <div><dt>${e(labels.retention)}</dt><dd>${e(sign.retention)}</dd></div>
      <div><dt>${e(labels.masks)}</dt><dd>${e(sign.masks)}</dd></div>
      <div><dt>${e(labels.rights)}</dt><dd>${e(sign.rights)}</dd></div>
      <div><dt>${e(labels.more)}</dt><dd>${e(sign.fullNoticeUrl)}</dd></div>
    </dl>
    <footer class="foot">
      Standard: ${e(sign.standard)} | Generated: ${e(sign.generatedAt)} | Zone SHA-256: ${e(sign.zoneDigestSha256 || 'unverified')} | Sign SHA-256: ${e(sign.signageSha256)}
    </footer>
  </main>
</body>
</html>`
}
