import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { buildMoveGpxTrack, buildMoveQgcPlan } from '../../Support/herding/mavlink'
import { auditMoveRecord } from '../../Support/herding/moves'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `GET /api/herding/{id}/audit`
 *
 * Returns a regulator-ready TierSchG §3 compliance certificate and
 * Stockmanship scorecard JSON bundle (`?format=json`, default), a
 * QGroundControl MAVLink mission file (`?format=plan`), or a GPX 1.1
 * track (`?format=gpx`) for one move on the caller's holding.
 * Pass `?download=1` for a downloadable attachment.
 */
export default new Action({
  name: 'HerdingAuditAction',
  description: 'Download or inspect a TierSchG sec. 3 compliance audit bundle, QGroundControl .plan, or GPX track for a farm herding move',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-audit', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsWithScope(farmer, 'herding:read')
    if (ownedIds.length === 0)
      return Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null)
      return Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const result = await auditMoveRecord(ownedIds, moveId)
    if (!result.ok)
      return Response.json({ success: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    const format = String(request.get('format') ?? 'json').trim().toLowerCase()
    const download = String(request.get('download') ?? '').trim() === '1'
    const audit = result.audit as {
      herd?: { name?: string }
      route?: { from?: string, to?: string, geo?: { corridor: [number, number][], exclusions: [number, number][][] } | null }
      envelope?: { minAltitudeM?: number, maxDroneSpeedMs?: number }
      outcome?: { peakAltitudeM?: number }
      summary?: string
    }

    // A flight plan needs the route's positions on the ground, which only a
    // route over surveyed blocks has. None is made up for the others.
    const geo = audit.route?.geo
    if ((format === 'plan' || format === 'gpx') && !geo) {
      return Response.json({
        success: false,
        message: 'This move was not planned over surveyed blocks (or they were resurveyed since), so it has no positions to export. Import the blocks\' survey geometry and plan the move again.',
      }, { status: 422, headers: PRIVATE_JSON })
    }

    if (format === 'plan' && geo) {
      const plan = buildMoveQgcPlan({
        name: `${audit.herd?.name ?? 'Herd'}: ${audit.route?.from ?? ''} to ${audit.route?.to ?? ''}`,
        corridor: geo.corridor,
        exclusions: geo.exclusions,
        altitudeM: Math.max(audit.envelope?.minAltitudeM ?? 24, audit.outcome?.peakAltitudeM ?? 0),
        maxSpeedMs: audit.envelope?.maxDroneSpeedMs ?? 1.6,
      })
      const headers: Record<string, string> = {
        ...PRIVATE_JSON,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="openfarming-move-${moveId}.plan"`,
      }
      return new Response(`${JSON.stringify(plan, null, 2)}\n`, { status: 200, headers })
    }

    if (format === 'gpx' && geo) {
      const gpx = buildMoveGpxTrack({
        name: `${audit.herd?.name ?? 'Herd'}: ${audit.route?.from ?? ''} to ${audit.route?.to ?? ''}`,
        description: audit.summary ?? '',
        corridor: geo.corridor,
        altitudeM: Math.max(audit.envelope?.minAltitudeM ?? 24, audit.outcome?.peakAltitudeM ?? 0),
        maxSpeedMs: audit.envelope?.maxDroneSpeedMs ?? 1.6,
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
