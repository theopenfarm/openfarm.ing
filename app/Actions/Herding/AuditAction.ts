import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { holdingsForAction, noteRecordView, wholeHoldings } from '../../Support/holding-request'
import { buildMoveGpxTrack } from '../../Support/herding/mavlink'
import { auditMoveRecord } from '../../Support/herding/moves'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `GET /api/herding/{id}/audit`
 *
 * Returns a regulator-ready TierSchG §3 compliance certificate and
 * Stockmanship scorecard JSON bundle (`?format=json`, default), or the
 * animals' planned route as GPX 1.1 (`?format=gpx`), for one move on the
 * caller's holding.
 * Pass `?download=1` for a downloadable attachment.
 */
export default new Action({
  name: 'HerdingAuditAction',
  description: 'Download or inspect a TierSchG sec. 3 compliance audit bundle, or the animals\' GPX route, for a farm herding move',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-audit', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'herding:read')
    if (!access.ok)
      return Response.json({ success: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const ownedIds = wholeHoldings(access.reach)

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null)
      return Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const result = await auditMoveRecord(ownedIds, moveId)
    if (!result.ok)
      return Response.json({ success: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })
    noteRecordView(access.reach, result.farmId, farmer)

    const format = String(request.get('format') ?? 'json').trim().toLowerCase()
    const download = String(request.get('download') ?? '').trim() === '1'
    const audit = result.audit as {
      herd?: { name?: string }
      route?: { from?: string, to?: string, geo?: { corridor: [number, number][] } | null }
      summary?: string
    }

    // A move stores the animals' corridor, never where the aircraft flew. An
    // aircraft sent along it would cross the mob it must stand off from.
    if (format === 'plan') {
      return Response.json({
        success: false,
        message: 'Farm moves have no flight plan to export: only the route of the animals is recorded. Use format=gpx for that route.',
      }, { status: 422, headers: PRIVATE_JSON })
    }

    // The route's positions on the ground exist only for a route over
    // surveyed blocks. None is made up for the others.
    const geo = audit.route?.geo
    if (format === 'gpx' && !geo) {
      return Response.json({
        success: false,
        message: 'This move was not planned over surveyed blocks (or they were resurveyed since), so it has no positions to export. Import the blocks\' survey geometry and plan the move again.',
      }, { status: 422, headers: PRIVATE_JSON })
    }

    if (format === 'gpx' && geo) {
      const gpx = buildMoveGpxTrack({
        name: `Route of the animals, ${audit.herd?.name ?? 'herd'}: ${audit.route?.from ?? ''} to ${audit.route?.to ?? ''}`,
        description: ['The path planned for the animals on the ground. Not a flight path for an aircraft.', audit.summary].filter(Boolean).join(' '),
        corridor: geo.corridor,
      })
      const headers: Record<string, string> = {
        ...PRIVATE_JSON,
        'Content-Type': 'application/gpx+xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="openfarming-move-${moveId}.gpx"`,
      }
      return new Response(gpx, { status: 200, headers })
    }

    const headers: Record<string, string> = {
      ...PRIVATE_JSON,
      'Content-Type': 'application/json; charset=utf-8',
      ...(download ? { 'Content-Disposition': `attachment; filename="openfarming-move-${moveId}-audit.json"` } : {}),
    }

    return new Response(`${JSON.stringify(result.audit, null, 2)}\n`, { status: 200, headers })
  },
})
