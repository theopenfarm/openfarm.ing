import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { rejectMove } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { userFromNativeRequest } from '../../Support/session'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/herding/{id}/reject`
 *
 * Decline a planned herding proposal across any owned holding.
 */
export default new Action({
  name: 'HerdingRejectAction',
  description: 'Decline one planned herding move without authorising it',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-reject', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsWithScope(farmer, 'herding:authorise')
    if (ownedIds.length === 0) {
      return wantsHtml(request)
        ? seeOther('/dashboard?e=noholding', request)
        : Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const requestedFarmId = holdingId(request.get('farm_id') ?? request.get('farm'))
    const redirectFarmId = requestedFarmId && ownedIds.includes(requestedFarmId) ? requestedFarmId : null

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null) {
      return wantsHtml(request)
        ? seeOther(withFarmQuery('/dashboard/herding?e=reject', redirectFarmId), request)
        : Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })
    }

    // An empty reason leaves the planner's summary in place; the status says it was declined.
    const reason = String(request.get('reason') ?? '').trim().slice(0, 300)
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })

    return await runWithIdempotency({
      scope: `herding-reject:${farmer.id}:${moveId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { moveId, reason },
      execute: async () => {
        const result = await rejectMove(ownedIds, moveId, reason)

        if (wantsHtml(request)) {
          const targetFarm = Number((result.move as { farm_id?: unknown } | undefined)?.farm_id ?? 0) || redirectFarmId
          return seeOther(withFarmQuery(result.ok ? '/dashboard/herding?ok=rejected' : '/dashboard/herding?e=reject', targetFarm), request)
        }

        if (!result.ok)
          return Response.json({ success: false, message: result.error }, { status: result.status ?? 409, headers: PRIVATE_JSON })

        return Response.json({ data: result.move }, { headers: PRIVATE_JSON })
      },
    })
  },
})
