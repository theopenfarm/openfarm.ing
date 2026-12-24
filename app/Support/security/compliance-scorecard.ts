import type { SecurityOverview } from './incidents'
import { listFieldSprayLockouts } from '../agronomy/phi-rei-lockout'
import { summarizeEasaOccurrences } from '../fleet/easa-occurrence'
import { groundedAircraft } from '../fleet/flight-blackbox'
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
 */

export type PillarStatus = 'compliant' | 'attention_needed' | 'non_compliant'

export interface CompliancePillarScore {
  pillar: 'eu_aviation' | 'plant_protection' | 'tierschg_welfare' | 'gdpr_bdsg'
  status: PillarStatus
  score: number
  blockingFindings: string[]
  warnings: string[]
}

export interface HoldingComplianceScorecard {
  standard: 'OpenFarming-Compliance-Scorecard-v1'
  farmId: number
  farmName: string
  evaluatedAt: string
  overallScore: number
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

function pillarFrom(
  pillar: CompliancePillarScore['pillar'],
  blockingFindings: string[],
  warnings: string[],
): CompliancePillarScore {
  const score = Math.max(0, 100 - blockingFindings.length * 30 - warnings.length * 10)
  const status: PillarStatus = blockingFindings.length > 0
    ? 'non_compliant'
    : warnings.length > 0
      ? 'attention_needed'
      : 'compliant'
  return { pillar, status, score, blockingFindings, warnings }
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
  const avBlocks: string[] = []
  const avWarns: string[] = []
  const occ = summarizeEasaOccurrences(farmId, now)
  const grounded = groundedAircraft(farmId)
  if (occ.overdue72hCount > 0)
    avBlocks.push(`Reg. (EU) 376/2014: ${occ.overdue72hCount} mandatory aviation occurrence(s) overdue past 72-hour ECCAIRS deadline.`)
  else if (occ.unreportedMandatoryCount > 0)
    avWarns.push(`Reg. (EU) 376/2014: ${occ.unreportedMandatoryCount} mandatory aviation occurrence(s) pending ECCAIRS filing.`)
  if (grounded.length > 0)
    avWarns.push(`${grounded.length} aircraft currently grounded pending inspector release (${grounded.join(', ')}).`)
  if (overview.permit.soraPermitRef && !overview.permit.soraValid) {
    avBlocks.push('EASA Specific Category SORA permit has expired; aerial automated/night operations locked out.')
  }
  else if (overview.permit.soraPermitRef && overview.permit.soraExpiresAt) {
    const daysLeft = Math.floor((Date.parse(overview.permit.soraExpiresAt) - nowMs) / 86_400_000)
    if (Number.isFinite(daysLeft) && daysLeft <= 30)
      avWarns.push(`EASA Specific Category SORA permit expires in ${Math.max(0, daysLeft)} day(s); submit renewal to LBA/NAA immediately.`)
  }
  else if (!overview.permit.soraPermitRef) {
    avWarns.push('No SORA Specific-category permit recorded (Open Category VLOS only).')
  }
  if (overview.permit.soraValid && !overview.permit.nightStrobeVerified)
    avWarns.push('UAS.OPEN.060(2)(g): green flashing night anti-collision light verification not confirmed on permit.')

  // 2. Plant Protection Pillar
  const pppBlocks: string[] = []
  const pppWarns: string[] = []
  let activeLockouts = 0
  try {
    const lockouts = listFieldSprayLockouts(farmId)
    for (const l of lockouts) {
      const phiMs = Date.parse(l.phiExpiresAt)
      const reiMs = Date.parse(l.reiExpiresAt)
      if (!Number.isFinite(phiMs) || !Number.isFinite(reiMs))
        pppBlocks.push(`Unreadable PHI/REI lockout timestamps on parcel ${l.fieldName} (${l.productName}).`)
      else if (phiMs > nowMs || reiMs > nowMs)
        activeLockouts++
    }
    if (activeLockouts > 0)
      pppWarns.push(`${activeLockouts} parcel spray lockout(s) currently active (PHI/REI/grazing).`)
  }
  catch {
    pppBlocks.push('Plant-protection PHI/REI treatment ledger unavailable.')
  }

  // 3. TierSchG & Animal Welfare Pillar
  const tierBlocks: string[] = []
  const tierWarns: string[] = []
  try {
    const vets = listVeterinaryTreatments(farmId)
    let activeVet = 0
    for (const v of vets) {
      const m1 = Date.parse(v.milkClearedAt)
      const m2 = Date.parse(v.meatClearedAt)
      if (!Number.isFinite(m1) || !Number.isFinite(m2))
        tierBlocks.push(`TAMG / Reg. (EU) 2019/6: unreadable veterinary withdrawal dates on record ${v.id}.`)
      else if (m1 > nowMs || m2 > nowMs)
        activeVet++
    }
    if (activeVet > 0)
      tierWarns.push(`${activeVet} active TAMG veterinary milk/meat withdrawal hold(s) enforced.`)
  }
  catch {
    tierBlocks.push('TAMG veterinary withdrawal ledger unavailable.')
  }
  try {
    const rescueLinks = listKitzrettungLinks(farmId, now)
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
      tierWarns.push(`TierSchG §1 / BNatSchG §39: ${unrescuedFawns} fawn detection(s) in active Kitzrettung link(s) still awaiting rescue confirmation before mowing.`)
    if (unreleasedFawns > 0)
      tierWarns.push(`TierSchG §1: ${unreleasedFawns} rescued fawn(s) in active Kitzrettung link(s) still awaiting post-mowing release confirmation.`)
  }
  catch {
    tierWarns.push('Kitzrettung wildlife-rescue link ledger could not be inspected.')
  }

  // 4. GDPR & BDSG Pillar
  const gdprBlocks: string[] = []
  const gdprWarns: string[] = []
  const breaches = summarizeGdprBreaches(farmId, now)
  const dsars = summarizeGdprDsars(farmId, now)
  const chain = verifyHoldingAuditChain(farmId)
  const aiAct = summarizeAiActGovernance(farmId)

  if (breaches.overdue72hCount > 0)
    gdprBlocks.push(`GDPR Art. 33: ${breaches.overdue72hCount} personal data breach(es) overdue past 72-hour supervisory deadline.`)
  else if (breaches.unnotifiedAuthorityCount > 0)
    gdprWarns.push(`GDPR Art. 33: ${breaches.unnotifiedAuthorityCount} personal data breach(es) awaiting supervisory filing.`)
  if (breaches.unnotifiedSubjectsCount > 0)
    gdprBlocks.push(`GDPR Art. 34: ${breaches.unnotifiedSubjectsCount} high-risk breach(es) pending data subject notification.`)
  if (dsars.overdueCount > 0)
    gdprBlocks.push(`GDPR Art. 12(3): ${dsars.overdueCount} data subject request(s) overdue past statutory 1-month deadline.`)
  else if (dsars.openCount > 0)
    gdprWarns.push(`GDPR Art. 15-22: ${dsars.openCount} open data subject request(s) in progress.`)
  if (dsars.activeArt18Restrictions > 0)
    gdprWarns.push(`GDPR Art. 18: ${dsars.activeArt18Restrictions} active processing restriction(s) in force.`)
  if (overview.zone.retentionHours > BDSG_MAX_ROUTINE_RETENTION_HOURS)
    gdprBlocks.push(`BDSG §4: perimeter clip retention (${overview.zone.retentionHours} h) exceeds ${BDSG_MAX_ROUTINE_RETENTION_HOURS} h routine ceiling.`)
  else if (overview.zone.retentionHours > BDSG_RECOMMENDED_RETENTION_HOURS)
    gdprWarns.push(`BDSG §4: perimeter clip retention (${overview.zone.retentionHours} h) exceeds 72 h DSK benchmark.`)
  if (!overview.permit.gdprSignageVerifiedAt)
    gdprWarns.push('BDSG §4(2) / GDPR Art. 13: farm entrance monitoring signage verification not recorded.')
  if (!overview.permit.dpiaCompletedAt) {
    gdprWarns.push('GDPR Art. 35(3)(c): DPIA completion timestamp not yet recorded for perimeter/aerial monitoring.')
  }
  else {
    const dpiaMs = Date.parse(overview.permit.dpiaCompletedAt)
    if (Number.isFinite(dpiaMs) && (nowMs - dpiaMs) > 3 * 365 * 86_400_000)
      gdprWarns.push('GDPR Art. 35(11): DPIA is more than 3 years old and due for periodic review.')
  }
  if (aiAct.pendingHumanReview > 0)
    gdprWarns.push(`EU AI Act Art. 14: ${aiAct.pendingHumanReview} high-risk AI decision(s) awaiting human-in-the-loop sign-off.`)
  if (!chain.valid)
    gdprBlocks.push(`GDPR Art. 32: holding security audit hash chain integrity failed at sequence #${chain.brokenAtSeq ?? '?'}.`)

  const euAviation = pillarFrom('eu_aviation', avBlocks, avWarns)
  const plantProtection = pillarFrom('plant_protection', pppBlocks, pppWarns)
  const tierSchGWelfare = pillarFrom('tierschg_welfare', tierBlocks, tierWarns)
  const gdprBdsg = pillarFrom('gdpr_bdsg', gdprBlocks, gdprWarns)

  const overallScore = Math.round((euAviation.score + plantProtection.score + tierSchGWelfare.score + gdprBdsg.score) / 4)
  const blockingCount = avBlocks.length + pppBlocks.length + tierBlocks.length + gdprBlocks.length
  const warningCount = avWarns.length + pppWarns.length + tierWarns.length + gdprWarns.length
  const overallStatus: PillarStatus = blockingCount > 0
    ? 'non_compliant'
    : warningCount > 0
      ? 'attention_needed'
      : 'compliant'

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
