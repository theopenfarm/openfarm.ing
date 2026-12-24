import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { replayDrive, replayFlight } from '../../Support/flight-replay'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import type { HoldingPermission, HoldingReach } from '../../Support/holding-request'
import { auditHoldingAction, holdingsForAction, reachCovers, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { storedBytes } from '../../Support/stored-files'

/** Playing back flights and herd drives, and the pictures the drone took on them. */

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const missing = () => Response.json({ ok: false, message: 'Nothing to replay here.' }, { status: 404, headers: PRIVATE_JSON })

type Asked = RequestInstance & { headers: Headers, url: string }

/** Who asks, and the holdings where they hold `permission`; or the answer that refuses them. */
async function asker(request: RequestInstance, permission: HoldingPermission): Promise<{ farmer: NonNullable<Awaited<ReturnType<typeof userFromNativeRequest>>>, reach: HoldingReach[] } | Response> {
  const farmer = await userFromNativeRequest(request as unknown as Asked)
  if (!farmer?.id)
    return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
  const access = await holdingsForAction(request, farmer, permission)
  return access.ok ? { farmer, reach: access.reach } : refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
}

/** The flight with this id on one of the fields within reach. */
async function coveredFlight(reach: readonly HoldingReach[], id: number | null): Promise<{ id: number, farmId: number } | null> {
  const row = id === null || reach.length === 0
    ? null
    : await db.selectFrom('missions').select(['id', 'farm_id', 'field_id'])
        .where('id', '=', id).where('farm_id', 'in', reach.map(holding => holding.id)).executeTakeFirst()
  return row && reachCovers(reach, Number(row.farm_id), row.field_id === null ? null : Number(row.field_id))
    ? { id: Number(row.id), farmId: Number(row.farm_id) }
    : null
}

/** `GET /api/flights/{id}/replay` */
export const FlightReplayAction = new Action({
  name: 'FlightReplayAction',
  description: 'The track, camera pictures and findings of one flight, ready to play back',
  method: 'GET',

  async handle(request: RequestInstance) {
    const asked = await asker(request, 'flights:read')
    if (asked instanceof Response)
      return asked
    const flight = await coveredFlight(asked.reach, holdingId(request.getParam('id')))
    if (!flight)
      return missing()
    const findings = await holdingsForAction(request, asked.farmer, 'detections:read')
    const seen = findings.ok ? findings.reach.find(holding => holding.id === flight.farmId) : undefined
    const replay = await replayFlight(flight.farmId, flight.id, {
      flights: asked.reach.find(holding => holding.id === flight.farmId)!.fieldIds,
      detections: seen ? seen.fieldIds : [],
    })
    return replay ? Response.json({ data: replay }, { headers: PRIVATE_JSON }) : missing()
  },
})

/** `GET /api/herding/moves/{id}/replay` */
export const HerdMoveReplayAction = new Action({
  name: 'HerdMoveReplayAction',
  description: 'One herd drive, ready to play back',
  method: 'GET',

  async handle(request: RequestInstance) {
    const asked = await asker(request, 'herding:read')
    if (asked instanceof Response)
      return asked
    // A drive crosses fields, so it needs the whole holding.
    const farmIds = asked.reach.filter(holding => holding.fieldIds === null).map(holding => holding.id)
    const id = holdingId(request.getParam('id'))
    const move = id === null || farmIds.length === 0
      ? null
      : await db.selectFrom('herd_moves').select(['id', 'farm_id']).where('id', '=', id).where('farm_id', 'in', farmIds).executeTakeFirst()
    const replay = move && await replayDrive(Number(move.farm_id), Number(move.id))
    return replay ? Response.json({ data: replay }, { headers: PRIVATE_JSON }) : missing()
  },
})

/**
 * `GET /api/flights/{id}/frames/{sequence}`
 *
 * A picture from the drone's camera. Whoever may read the herding of the whole
 * holding sees those of a herd drive too.
 */
export const FlightFrameAction = new Action({
  name: 'FlightFrameAction',
  description: 'One picture the drone took during a flight',
  method: 'GET',

  async handle(request: RequestInstance) {
    const asked = await asker(request, { any: ['flights:read', 'herding:read'] })
    if (asked instanceof Response)
      return asked
    const id = holdingId(request.getParam('id'))
    const flights = await holdingsForAction(request, asked.farmer, 'flights:read')
    let flight = flights.ok ? await coveredFlight(flights.reach, id) : null
    if (!flight && id !== null) {
      const herding = await holdingsForAction(request, asked.farmer, 'herding:read')
      const whole = herding.ok ? herding.reach.filter(holding => holding.fieldIds === null) : []
      const drive = whole.length === 0
        ? null
        : await db.selectFrom('missions').select(['id', 'farm_id']).where('id', '=', id).where('purpose', '=', 'automated-herding')
            .where('farm_id', 'in', whole.map(holding => holding.id)).executeTakeFirst()
      flight = drive ? { id: Number(drive.id), farmId: Number(drive.farm_id) } : null
    }
    const sequence = holdingId(request.getParam('sequence'))
    const frame = flight && sequence !== null && await db.selectFrom('flight_frames').select(['content', 'content_base64'])
      .where('mission_id', '=', flight.id).where('farm_id', '=', flight.farmId).where('sequence', '=', sequence).executeTakeFirst()
    const bytes = frame ? storedBytes(frame) : null
    if (!bytes)
      return missing()
    return new Response(bytes, {
      headers: {
        'Content-Type': 'image/jpeg',
        // The same picture comes round again each time the replay is played.
        'Cache-Control': 'private, max-age=600',
        'Vary': 'Cookie, Authorization',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'default-src \'none\'; sandbox',
      },
    })
  },
})

/** `POST /api/flights/{id}/frames/remove`: pictures can show what they were not meant to, such as a passer-by. */
export const FlightFramesRemoveAction = new Action({
  name: 'FlightFramesRemoveAction',
  description: 'Delete the camera pictures of a flight and keep the flight',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('flight-frames-remove', 30).per('minute')
    const asked = await asker(request, 'flights:write')
    if (asked instanceof Response)
      return asked
    const flight = await coveredFlight(asked.reach, holdingId(request.getParam('id')))
    if (!flight)
      return wantsHtml(request) ? seeOther('/dashboard/flights?e=notfound', request) : missing()
    const removed = await db.deleteFrom('flight_frames').where('mission_id', '=', flight.id).where('farm_id', '=', flight.farmId).returning(['id']).execute()
    if (removed.length > 0)
      auditHoldingAction(request as unknown as Asked, asked.farmer, flight.farmId, { action: 'flight_frames_removed', target: `mission:${flight.id}`, metadata: { pictures: removed.length } })
    return wantsHtml(request)
      ? seeOther(withFarmQuery(`/dashboard/replay?flight=${flight.id}&ok=removed`, flight.farmId), request)
      : Response.json({ ok: true, removed: removed.length }, { headers: PRIVATE_JSON })
  },
})
