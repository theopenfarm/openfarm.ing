import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { launchHold } from '../../Support/fleet/flight-blackbox'
import { parseWeatherFromRequest, startMove } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/{id}/start`
 *
 * Dispatch an authorised herding move into `flying`, refusing if the human
 * authorisation window has lapsed or the aircraft is grounded.
 */
export default new Action({
  name: 'HerdingStartAction',
  description: 'Start an authorised herding move within its open window',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-start', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsWithScope(farmer, 'herding:authorise')
    if (ownedIds.length === 0)
      return Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null)
      return Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const missionRaw = request.get('mission_id')
    const missionId = missionRaw == null || missionRaw === '' ? undefined : holdingId(missionRaw)
    if (missionId === null)
      return Response.json({ success: false, message: 'Invalid mission ID.' }, { status: 422, headers: PRIVATE_JSON })

    const aircraftSerial = String(request.get('aircraft_serial') ?? '').trim().slice(0, 64)
    const weather = parseWeatherFromRequest(key => request.get(key))
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })
    return await runWithIdempotency({
      scope: `herding-start:${farmer.id}:${moveId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { moveId, missionId: missionId ?? null, aircraftSerial, ...(weather ? { weather } : {}) },
      execute: async () => {
        const move = await db.selectFrom('herd_moves').select(['farm_id']).where('id', '=', moveId).where('farm_id', 'in', ownedIds).executeTakeFirst()
        const hold = move ? launchHold(Number(move.farm_id), aircraftSerial) : null
        if (hold)
          return Response.json({ success: false, message: hold.message }, { status: hold.status, headers: PRIVATE_JSON })

        const result = await startMove(ownedIds, moveId, missionId, new Date(), weather)
        if (!result.ok)
          return Response.json({ success: false, message: result.error }, { status: result.status ?? 409, headers: PRIVATE_JSON })

        return Response.json({ data: result.move }, { headers: PRIVATE_JSON })
      },
    })
  },
})
