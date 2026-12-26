import type { SecurityOverview } from './incidents'
import { listFieldSprayLockouts } from '../agronomy/phi-rei-lockout'
import { summarizeEasaOccurrences } from '../fleet/easa-occurrence'
import { groundedAircraft, listFlightBlackboxRecords } from '../fleet/flight-blackbox'
import { listVeterinaryTreatments } from '../herding/veterinary-withdrawal'
import { listKitzrettungLinks } from '../wildlife/kitzrettung'
import { summarizeAiActGovernance } from './ai-act-ledger'
import { summarizeGdprBreaches, summarizeGdprDsars } from './gdpr-governance'
import { verifyHoldingAuditChain } from './holding-audit'
import { BDSG_MAX_ROUTINE_RETENTION_HOURS, BDSG_RECOMMENDED_RETENTION_HOURS, canonicalJson, sha256Hex } from './privacy'

/**
 * Unified Four-Pillar Live Regulatory Compliance Scorecard
 * (EU Aviation, Plant Protection, German TierSchG, GDPR / BDSG).
 *
 * Inspects a holding's live operational records (SORA permits, grounded
 * aircraft, 72-hour EASA occurrences, PHI/REI spray lockouts, TAMG veterinary
 * withdrawals, BDSG §4 video retention/signage/DPIA, Art. 33 breaches, Art.
 * 15-22 DSARs, and audit-chain integrity) to compute a deterministic 0-100
 * score and SHA-256 sealed compliance summary for auditors, insurers, and CLI.
 *
 * A pillar the holding has recorded nothing for has no score: silence is not
 * compliance. A lockout or withdrawal that is running is the rule being kept,
 * so it is a note and costs nothing.
 */

export type PillarStatus = 'compliant' | 'attention_needed' | 'non_compliant' | 'not_assessed'
export type PillarKey = 'eu_aviation' | 'plant_protection' | 'tierschg_welfare' | 'gdpr_bdsg'

/** One reason behind a score. `code` is worded in the reader's language under `enums.complianceFinding`. */
export interface ComplianceFinding {
  code: string
  level: 'blocking' | 'warning' | 'note'
  count: number | null
  detail: string
}

export interface CompliancePillarScore {
  pillar: PillarKey
  status: PillarStatus
  /** Null when the holding has recorded nothing to judge it by. */
  score: number | null
  blockingFindings: string[]
  warnings: string[]
  notes: string[]
  findings: ComplianceFinding[]
}

export interface HoldingComplianceScorecard {
  standard: 'OpenFarming-Compliance-Scorecard-v1'
  farmId: number
  farmName: string
  evaluatedAt: string
  /** The average of the pillars that have a score, or null when none has. */
  overallScore: number | null
  overallStatus: PillarStatus
  pillars: {
    euAviation: CompliancePillarScore
    plantProtection: CompliancePillarScore
    tierSchGWelfare: CompliancePillarScore
    gdprBdsg: CompliancePillarScore
  }
  blockingCount: number
  warningCount: number
  scorecardSha256: string
}

/** Collects what was found on one pillar, with the English wording the archive keeps. */
class Pillar {
  private readonly found: Array<ComplianceFinding & { text: string }> = []

  constructor(private readonly pillar: PillarKey) {}

  add(level: ComplianceFinding['level'], code: string, text: string, values: { count?: number, detail?: string } = {}): void {
    this.found.push({ level, code, text, count: values.count ?? null, detail: values.detail ?? '' })
  }

  /** `recorded` is whether the holding keeps any records here at all. */
  score(recorded: boolean): CompliancePillarScore {
    const texts = (level: ComplianceFinding['level']) => this.found.filter(item => item.level === level).map(item => item.text)
    const [blockingFindings, warnings, notes] = [texts('blocking'), texts('warning'), texts('note')]
    const assessed = recorded || this.found.length > 0
    return {
      pillar: this.pillar,
      status: !assessed ? 'not_assessed' : blockingFindings.length > 0 ? 'non_compliant' : warnings.length > 0 ? 'attention_needed' : 'compliant',
      score: assessed ? Math.max(0, 100 - blockingFindings.length * 30 - warnings.length * 10) : null,
      blockingFindings,
      warnings,
      notes,
      findings: this.found.map(({ text: _text, ...finding }) => finding),
    }
  }
}

export function evaluateHoldingComplianceScorecard(input: {
  farmId: number
  farmName: string
  overview: SecurityOverview
  now?: Date
}): HoldingComplianceScorecard {
  const now = input.now ?? new Date()
  const nowMs = now.getTime()
  const { farmId, farmName, overview } = input

  // 1. EU Aviation Pillar
  const aviation = new Pillar('eu_aviation')
  const occ = summarizeEasaOccurrences(farmId, now)
  const grounded = groundedAircraft(farmId)
  if (occ.overdue72hCount > 0)
    aviation.add('blocking', 'occurrence_overdue', `Reg. (EU) 376/2014: ${occ.overdue72hCount} mandatory aviation occurrence(s) overdue past 72-hour ECCAIRS deadline.`, { count: occ.overdue72hCount })
  else if (occ.unreportedMandatoryCount > 0)
    aviation.add('warning', 'occurrence_unreported', `Reg. (EU) 376/2014: ${occ.unreportedMandatoryCount} mandatory aviation occurrence(s) pending ECCAIRS filing.`, { count: occ.unreportedMandatoryCount })
  if (grounded.length > 0)
    aviation.add('warning', 'aircraft_grounded', `${grounded.length} aircraft currently grounded pending inspector release (${grounded.join(', ')}).`, { count: grounded.length, detail: grounded.join(', ') })
  if (overview.permit.soraPermitRef && !overview.permit.soraValid) {
    aviation.add('blocking', 'permit_expired', 'EASA Specific Category SORA permit has expired; aerial automated/night operations locked out.')
  }
  else if (overview.permit.soraPermitRef && overview.permit.soraExpiresAt) {
    const daysLeft = Math.floor((Date.parse(overview.permit.soraExpiresAt) - nowMs) / 86_400_000)
    if (Number.isFinite(daysLeft) && daysLeft <= 30)
      aviation.add('warning', 'permit_expiring', `EASA Specific Category SORA permit expires in ${Math.max(0, daysLeft)} day(s); submit renewal to LBA/NAA immediately.`, { count: Math.max(0, daysLeft) })
  }
  if (overview.permit.soraValid && !overview.permit.nightStrobeVerified)
    aviation.add('warning', 'night_light', 'UAS.OPEN.060(2)(g): green flashing night anti-collision light verification not confirmed on permit.')

  // 2. Plant Protection Pillar
  const plants = new Pillar('plant_protection')
  let sprayRecords = 0
  let activeLockouts = 0
  try {
    const lockouts = listFieldSprayLockouts(farmId)
    sprayRecords = lockouts.length
    for (const l of lockouts) {
      const phiMs = Date.parse(l.phiExpiresAt)
      const reiMs = Date.parse(l.reiExpiresAt)
      if (!Number.isFinite(phiMs) || !Number.isFinite(reiMs))
        plants.add('blocking', 'lockout_unreadable', `Unreadable PHI/REI lockout timestamps on parcel ${l.fieldName} (${l.productName}).`, { detail: `${l.fieldName}, ${l.productName}` })
      else if (phiMs > nowMs || reiMs > nowMs)
        activeLockouts++
    }
    if (activeLockouts > 0)
      plants.add('note', 'lockouts_active', `${activeLockouts} parcel spray lockout(s) currently active (PHI/REI/grazing).`, { count: activeLockouts })
  }
  catch {
    plants.add('blocking', 'spray_records_unavailable', 'Plant-protection PHI/REI treatment ledger unavailable.')
  }

  // 3. TierSchG & Animal Welfare Pillar
  const welfare = new Pillar('tierschg_welfare')
  let animalRecords = 0
  try {
    const vets = listVeterinaryTreatments(farmId)
    let activeVet = 0
    animalRecords += vets.length
    for (const v of vets) {
      const m1 = Date.parse(v.milkClearedAt)
      const m2 = Date.parse(v.meatClearedAt)
      if (!Number.isFinite(m1) || !Number.isFinite(m2))
        welfare.add('blocking', 'withdrawal_unreadable', `TAMG / Reg. (EU) 2019/6: unreadable veterinary withdrawal dates on record ${v.id}.`, { detail: String(v.id) })
      else if (m1 > nowMs || m2 > nowMs)
        activeVet++
    }
    if (activeVet > 0)
      welfare.add('note', 'withdrawals_active', `${activeVet} active TAMG veterinary milk/meat withdrawal hold(s) enforced.`, { count: activeVet })
  }
  catch {
    welfare.add('blocking', 'treatments_unavailable', 'TAMG veterinary withdrawal ledger unavailable.')
  }
  try {
    const rescueLinks = listKitzrettungLinks(farmId, now)
    animalRecords += rescueLinks.length
    let unrescuedFawns = 0
    let unreleasedFawns = 0
    for (const link of rescueLinks) {
      for (const pin of link.pins) {
        if (!pin.rescued)
          unrescuedFawns++
        else if (!pin.released)
          unreleasedFawns++
      }
    }
    if (unrescuedFawns > 0)
      welfare.add('warning', 'fawns_waiting', `TierSchG §1 / BNatSchG §39: ${unrescuedFawns} fawn detection(s) in active Kitzrettung link(s) still awaiting rescue confirmation before mowing.`, { count: unrescuedFawns })
    if (unreleasedFawns > 0)
      welfare.add('warning', 'fawns_unreleased', `TierSchG §1: ${unreleasedFawns} rescued fawn(s) in active Kitzrettung link(s) still awaiting post-mowing release confirmation.`, { count: unreleasedFawns })
  }
  catch {
    welfare.add('warning', 'rescue_unavailable', 'Kitzrettung wildlife-rescue link ledger could not be inspected.')
  }

  // 4. GDPR & BDSG Pillar
  const privacy = new Pillar('gdpr_bdsg')
  const breaches = summarizeGdprBreaches(farmId, now)
  const dsars = summarizeGdprDsars(farmId, now)
  const chain = verifyHoldingAuditChain(farmId)
  const aiAct = summarizeAiActGovernance(farmId)

  if (breaches.overdue72hCount > 0)
    privacy.add('blocking', 'breach_overdue', `GDPR Art. 33: ${breaches.overdue72hCount} personal data breach(es) overdue past 72-hour supervisory deadline.`, { count: breaches.overdue72hCount })
  else if (breaches.unnotifiedAuthorityCount > 0)
    privacy.add('warning', 'breach_unreported', `GDPR Art. 33: ${breaches.unnotifiedAuthorityCount} personal data breach(es) awaiting supervisory filing.`, { count: breaches.unnotifiedAuthorityCount })
  if (breaches.unnotifiedSubjectsCount > 0)
    privacy.add('blocking', 'breach_people_untold', `GDPR Art. 34: ${breaches.unnotifiedSubjectsCount} high-risk breach(es) pending data subject notification.`, { count: breaches.unnotifiedSubjectsCount })
  if (dsars.overdueCount > 0)
    privacy.add('blocking', 'request_overdue', `GDPR Art. 12(3): ${dsars.overdueCount} data subject request(s) overdue past statutory 1-month deadline.`, { count: dsars.overdueCount })
  else if (dsars.openCount > 0)
    privacy.add('note', 'requests_open', `GDPR Art. 15-22: ${dsars.openCount} open data subject request(s) in progress.`, { count: dsars.openCount })
  if (dsars.activeArt18Restrictions > 0)
    privacy.add('note', 'restrictions_active', `GDPR Art. 18: ${dsars.activeArt18Restrictions} active processing restriction(s) in force.`, { count: dsars.activeArt18Restrictions })
  if (overview.zone.retentionHours > BDSG_MAX_ROUTINE_RETENTION_HOURS)
    privacy.add('blocking', 'retention_over', `BDSG §4: perimeter clip retention (${overview.zone.retentionHours} h) exceeds ${BDSG_MAX_ROUTINE_RETENTION_HOURS} h routine ceiling.`, { count: overview.zone.retentionHours })
  else if (overview.zone.retentionHours > BDSG_RECOMMENDED_RETENTION_HOURS)
    privacy.add('warning', 'retention_long', `BDSG §4: perimeter clip retention (${overview.zone.retentionHours} h) exceeds 72 h DSK benchmark.`, { count: overview.zone.retentionHours })
  // A sign and an impact assessment are for a holding that watches something.
  const watches = overview.sensors.length > 0
  if (watches && !overview.permit.gdprSignageVerifiedAt)
    privacy.add('warning', 'signage_missing', 'BDSG §4(2) / GDPR Art. 13: farm entrance monitoring signage verification not recorded.')
  if (!overview.permit.dpiaCompletedAt) {
    if (watches)
      privacy.add('warning', 'dpia_missing', 'GDPR Art. 35(3)(c): DPIA completion timestamp not yet recorded for perimeter/aerial monitoring.')
  }
  else {
    const dpiaMs = Date.parse(overview.permit.dpiaCompletedAt)
    if (Number.isFinite(dpiaMs) && (nowMs - dpiaMs) > 3 * 365 * 86_400_000)
      privacy.add('warning', 'dpia_old', 'GDPR Art. 35(11): DPIA is more than 3 years old and due for periodic review.')
  }
  if (aiAct.pendingHumanReview > 0)
    privacy.add('warning', 'ai_review_waiting', `EU AI Act Art. 14: ${aiAct.pendingHumanReview} high-risk AI decision(s) awaiting human-in-the-loop sign-off.`, { count: aiAct.pendingHumanReview })
  if (!chain.valid)
    privacy.add('blocking', 'trail_broken', `GDPR Art. 32: holding security audit hash chain integrity failed at sequence #${chain.brokenAtSeq ?? '?'}.`, { count: chain.brokenAtSeq ?? 0 })

  const euAviation = aviation.score(Boolean(overview.permit.soraPermitRef) || occ.total > 0 || listFlightBlackboxRecords(farmId).length > 0)
  const plantProtection = plants.score(sprayRecords > 0)
  const tierSchGWelfare = welfare.score(animalRecords > 0)
  const gdprBdsg = privacy.score(watches || breaches.total > 0 || dsars.total > 0 || Boolean(overview.permit.gdprSignageVerifiedAt || overview.permit.dpiaCompletedAt))
  const all = [euAviation, plantProtection, tierSchGWelfare, gdprBdsg]
  const scores = all.map(pillar => pillar.score).filter(score => score !== null)

  const overallScore = scores.length > 0 ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null
  const blockingCount = all.reduce((sum, pillar) => sum + pillar.blockingFindings.length, 0)
  const warningCount = all.reduce((sum, pillar) => sum + pillar.warnings.length, 0)
  const overallStatus: PillarStatus = blockingCount > 0
    ? 'non_compliant'
    : warningCount > 0
      ? 'attention_needed'
      : scores.length > 0 ? 'compliant' : 'not_assessed'

  const core = {
    standard: 'OpenFarming-Compliance-Scorecard-v1' as const,
    farmId,
    farmName,
    evaluatedAt: now.toISOString(),
    overallScore,
    overallStatus,
    pillars: {
      euAviation,
      plantProtection,
      tierSchGWelfare,
      gdprBdsg,
    },
    blockingCount,
    warningCount,
  }

  return {
    ...core,
    scorecardSha256: sha256Hex(canonicalJson(core)),
  }
}
