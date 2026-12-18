import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { auditMoveRecord } from '../../Support/herding/moves'
import { userFromRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `GET /api/herding/{id}/audit`
 *
 * Returns a regulator-ready TierSchG §3 compliance certificate and
 * Stockmanship scorecard JSON bundle for one move on the caller's holding.
 * Pass `?download=1` for a downloadable `.json` attachment.
 */
export default new Action({
  name: 'HerdingAuditAction',
  description: 'Download or inspect a TierSchG sec. 3 compliance audit bundle for a farm herding move',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-audit', 60).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null)
      return Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const result = await auditMoveRecord(ownedIds, moveId)
    if (!result.ok)
      return Response.json({ success: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    const download = String(request.get('download') ?? '').trim() === '1'
    const headers: Record<string, string> = {
      ...PRIVATE_JSON,
      'Content-Type': 'application/json; charset=utf-8',
      ...(download ? { 'Content-Disposition': `attachment; filename="openfarming-move-${moveId}-audit.json"` } : {}),
    }

    return new Response(`${JSON.stringify(result.audit, null, 2)}\n`, { status: 200, headers })
  },
})
