import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { parseWeatherFromRequest, startMove } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/{id}/start`
 *
 * Dispatch an authorised herding move into `flying`, refusing if the human
 * authorisation window has lapsed.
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

    const weather = parseWeatherFromRequest(key => request.get(key))
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })
    return await runWithIdempotency({
      scope: `herding-start:${farmer.id}:${moveId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { moveId, missionId: missionId ?? null, ...(weather ? { weather } : {}) },
      execute: async () => {
        const result = await startMove(ownedIds, moveId, missionId, new Date(), weather)
        if (!result.ok)
          return Response.json({ success: false, message: result.error }, { status: result.status ?? 409, headers: PRIVATE_JSON })

        return Response.json({ data: result.move }, { headers: PRIVATE_JSON })
      },
    })
  },
})
