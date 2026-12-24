import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import HerdMove from '../../Models/HerdMove'
import { holdingId } from '../../Support/farmer-ownership'
import { holdingsForAction, noteRecordView, wholeHoldings } from '../../Support/holding-request'
import { canonicalJson, sha256Hex } from '../../Support/security/privacy'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const HerdingWelfareReportAction = new Action({
  name: 'HerdingWelfareReportAction',
  description: 'Export signed animal-welfare audit report for a completed or aborted herding move',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-welfare-report', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'herding:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const ownedIds = wholeHoldings(access.reach)
    const moveId = holdingId(request.getParam('id'))
    if (!moveId || ownedIds.length === 0)
      return Response.json({ ok: false, message: 'Herding move not found.' }, { status: 404, headers: PRIVATE_JSON })

    const move = await HerdMove.where('id', moveId).whereIn('farm_id', ownedIds).first() as any
    if (!move?.id)
      return Response.json({ ok: false, message: 'Herding move not found.' }, { status: 404, headers: PRIVATE_JSON })

    noteRecordView(access.reach, Number(move.farm_id), farmer)

    if (!['complete', 'aborted'].includes(move.status) || !move.started_at || !move.completed_at)
      return Response.json({ ok: false, message: 'A finished drive is required.' }, { status: 409, headers: PRIVATE_JSON })

    const reportCore = {
      standard: 'OpenFarming-AnimalWelfare-Audit-v1',
      moveId: Number(move.id),
      farmId: Number(move.farm_id),
      herdId: Number(move.herd_id),
      status: String(move.status ?? ''),
      reason: String(move.reason ?? 'rotation'),
      welfareLimits: {
        maxReceivedSplDb: move.max_received_spl_db ?? null,
        minStandoffM: move.min_standoff_m ?? null,
        maxDurationMinutes: move.max_drive_minutes ?? null,
      },
      observedOutcome: {
        peakReceivedSplDb: move.peak_received_spl_db ?? null,
        closestApproachM: move.closest_approach_m ?? null,
        easeOffs: move.ease_offs ?? null,
        stragglers: move.head_stragglers ?? null,
        abortReason: move.abort_reason ? String(move.abort_reason) : null,
      },
      completedAt: move.completed_at ? String(move.completed_at) : null,
      generatedAt: new Date().toISOString(),
    }

    return Response.json({
      ok: true,
      data: {
        ...reportCore,
        auditSha256: sha256Hex(canonicalJson(reportCore)),
      },
    }, { headers: PRIVATE_JSON })
  },
})
