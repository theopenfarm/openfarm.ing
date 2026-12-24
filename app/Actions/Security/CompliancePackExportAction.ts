import { Action } from '@stacksjs/actions'
import { holdingReport } from '../../Support/agronomy/holding-report'
import { dashboardFor } from '../../Support/dashboard'
import { summarizeEasaOccurrences } from '../../Support/fleet/easa-occurrence'
import { holdingForAction } from '../../Support/holding-request'
import { everyMoveFor } from '../../Support/herding/moves'
import { evaluateHoldingComplianceScorecard } from '../../Support/security/compliance-scorecard'
import { summarizeGdprBreaches, summarizeGdprDsars } from '../../Support/security/gdpr-governance'
import { securityOverviewFor } from '../../Support/security/incidents'
import { measuredCertificate } from '../../Support/security/measured-readiness'
import { canonicalJson, sha256Hex } from '../../Support/security/privacy'
import { requireScopedHolding, userFromNativeRequest } from '../../Support/session'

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
    const complianceScorecard = evaluateHoldingComplianceScorecard({
      farmId: selectedFarmId,
      farmName: board.farm!.name,
      overview,
    })
    const generatedAt = new Date().toISOString()

    const pack = {
      version: 1,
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
        easaOccurrences: summarizeEasaOccurrences(selectedFarmId),
        gdprBreaches: summarizeGdprBreaches(selectedFarmId),
        gdprDsars: summarizeGdprDsars(selectedFarmId),
      },
    }

    const archiveSha256 = sha256Hex(canonicalJson(pack))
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
