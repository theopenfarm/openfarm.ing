import { Action } from '@stacksjs/actions'
import { holdingReport } from '../../Support/agronomy/holding-report'
import { OPERATOR } from '../../Support/content/operator'
import { dashboardFor } from '../../Support/dashboard'
import { buildEccairs2OccurrenceExport, summarizeEasaOccurrences } from '../../Support/fleet/easa-occurrence'
import { everyMoveFor } from '../../Support/herding/moves'
import { holdingForAction } from '../../Support/holding-request'
import { summarizeAiActGovernance } from '../../Support/security/ai-act-ledger'
import { evaluateHoldingComplianceScorecard } from '../../Support/security/compliance-scorecard'
import { buildBdsgSection4Signage } from '../../Support/security/gdpr-extended'
import { buildHoldingGdprRopa, listGdprBreaches, listGdprDsars, summarizeGdprBreaches, summarizeGdprDsars } from '../../Support/security/gdpr-governance'
import { recordHoldingAudit, verifyHoldingAuditChain } from '../../Support/security/holding-audit'
import { securityOverviewFor } from '../../Support/security/incidents'
import { measuredCertificate } from '../../Support/security/measured-readiness'
import { canonicalJson, sha256Hex } from '../../Support/security/privacy'
import { requireScopedHolding, userFromNativeRequest } from '../../Support/session'
import { listKitzrettungLinks } from '../../Support/wildlife/kitzrettung'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/compliance/export`
 *
 * Exports a single tamper-evident Annual Regulator & Insurer Compliance Archive
 * combining Düngeverordnung totals, TierSchG §3 herding records, SORA / BDSG §4
 * security metrics, weekly readiness drill, and an Insurer Risk Certificate.
 */
export default new Action({
  name: 'CompliancePackExportAction',
  description: 'Export unified regulator and insurer compliance archive with risk certificate',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    // The archive draws on all three areas, so it takes the permission to read each.
    const access = await holdingForAction(request, farmer, { all: ['security:read', 'sustainability:read', 'herding:read'] })
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const selectedFarmId = access.farm.id

    const [board, overview, herdingMoves] = await Promise.all([
      dashboardFor(Number(farmer.id), selectedFarmId, farmer),
      securityOverviewFor(selectedFarmId),
      everyMoveFor([selectedFarmId]),
    ])

    const report = await holdingReport(selectedFarmId, board.farm!.name).catch(() => null)
    if (!report)
      return Response.json({ ok: false, message: 'Check reporting sources and reconcile missing application evidence.' }, { status: 503, headers: PRIVATE_JSON })
    const { ledger: sustainability, activity, nutrient } = report
    const { certificate: insurerCertificate, drill } = measuredCertificate(board.farm!.name, overview)
    const now = new Date()
    const generatedAt = now.toISOString()
    const farmName = board.farm!.name
    const dpoContactEmail = OPERATOR.dataProtection?.email ?? OPERATOR.email
    const complianceScorecard = evaluateHoldingComplianceScorecard({
      farmId: selectedFarmId,
      farmName,
      overview,
      now,
    })
    const article30Ropa = buildHoldingGdprRopa({
      farmId: selectedFarmId,
      farmName,
      controllerName: farmName,
      dpoContactEmail,
      securityRetentionHours: overview.zone.retentionHours,
      dpiaCompletedAt: overview.permit.dpiaCompletedAt,
    })
    const eccairs2Occurrences = buildEccairs2OccurrenceExport(selectedFarmId, now)
    const auditChainVerification = verifyHoldingAuditChain(selectedFarmId)
    const aiActGovernance = summarizeAiActGovernance(selectedFarmId)
    const kitzrettungLinks = listKitzrettungLinks(selectedFarmId, now).map(link => ({
      sessionId: link.sessionId,
      fieldId: link.fieldId,
      fieldName: link.fieldName,
      expiresAt: link.expiresAt,
      totalPins: link.pins.length,
      rescuedCount: link.pins.filter(pin => pin.rescued).length,
      releasedCount: link.pins.filter(pin => pin.released).length,
    }))
    const bdsgSection4Signage = buildBdsgSection4Signage({
      farmId: selectedFarmId,
      controllerName: farmName,
      dpoContactEmail,
      retentionHours: overview.zone.retentionHours,
      zoneDigestSha256: overview.zone.zoneDigestSha256,
      privacyMaskCount: overview.zone.privacyMaskCount,
      dpiaCompletedAt: overview.permit.dpiaCompletedAt,
      privacyPolicyUrl: 'https://openfarm.ing/privacy',
      locale: 'de',
      now,
    })

    const pack = {
      version: 2,
      generatedAt,
      holding: { id: selectedFarmId, ...(board.farm ?? {}) },
      complianceScorecard,
      insurerCertificate,
      readinessDrill: drill,
      sustainability, activity, nutrient,
      tierSchGHerding: {
        totalMoves: herdingMoves.length,
        completedMoves: herdingMoves.filter(m => m.status === 'complete').length,
        abortedMoves: herdingMoves.filter(m => m.status === 'aborted').length,
        kitzrettungLinks,
      },
      gdprAndSecurity: {
        mode: overview.mode,
        zoneDigestSha256: overview.zone.zoneDigestSha256,
        retentionHours: overview.zone.retentionHours,
        legalHolds: overview.metrics.legalHolds,
        purgedCount: overview.metrics.purgedCount,
        soraPermitRef: overview.permit.soraPermitRef,
        soraValid: overview.permit.soraValid,
        gdprSignageVerifiedAt: overview.permit.gdprSignageVerifiedAt,
        dpiaCompletedAt: overview.permit.dpiaCompletedAt,
        auditChainVerification,
        aiActGovernance,
        article30Ropa,
        bdsgSection4Signage,
        eccairs2Occurrences,
        easaOccurrences: summarizeEasaOccurrences(selectedFarmId, now),
        gdprBreaches: summarizeGdprBreaches(selectedFarmId, now),
        gdprBreachRegister: listGdprBreaches(selectedFarmId, now),
        gdprDsars: summarizeGdprDsars(selectedFarmId, now),
        gdprDsarRegister: listGdprDsars(selectedFarmId, now),
      },
    }

    const archiveSha256 = sha256Hex(canonicalJson(pack))
    recordHoldingAudit(selectedFarmId, {
      actor: String(farmer.email ?? `user:${farmer.id}`),
      action: 'compliance.pack.exported',
      target: `holding:${selectedFarmId}`,
      metadata: { version: pack.version, archiveSha256, overallScore: complianceScorecard.overallScore },
    })
    return Response.json(
      { ok: true, archiveSha256, data: pack },
      {
        headers: {
          ...PRIVATE_JSON,
          'Content-Disposition': `attachment; filename="openfarming-compliance-pack-farm-${selectedFarmId}.json"`,
        },
      },
    )
  },
})

export const ComplianceScorecardAction = new Action({
  name: 'ComplianceScorecardAction',
  description: 'Evaluate live four-pillar EU aviation, plant-protection, TierSchG, and GDPR/BDSG compliance scorecard for the holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    const overview = await securityOverviewFor(scoped.farmId)
    const scorecard = evaluateHoldingComplianceScorecard({
      farmId: scoped.farmId,
      farmName: scoped.farmName ?? `Holding #${scoped.farmId}`,
      overview,
    })
    return Response.json({ ok: true, data: scorecard }, { headers: scoped.headers })
  },
})
