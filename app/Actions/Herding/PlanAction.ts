import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Herd from '../../Models/Herd'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { planMove } from '../../Support/herding/moves'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/plan`
 *
 * Propose a move across any holding owned by the signed-in farmer.
 */
export default new Action({
  name: 'HerdingPlanAction',
  description: 'Plan a herding move for one of the farmer’s mobs',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-plan', 30).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0) {
      return wantsHtml(request)
        ? seeOther('/dashboard?e=noholding', request)
        : Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const herdId = holdingId(request.get('herd_id'))
    const toFieldId = holdingId(request.get('to_field_id'))
    if (herdId === null || toFieldId === null) {
      return wantsHtml(request)
        ? seeOther('/dashboard/herding?e=plan', request)
        : Response.json({ success: false, message: 'Valid mob and destination block IDs are required.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const ownedHerd = await Herd.where('id', herdId).whereIn('farm_id', ownedIds).first() as any
    if (!ownedHerd?.id) {
      return wantsHtml(request)
        ? seeOther('/dashboard/herding?e=plan', request)
        : Response.json({ success: false, message: 'No such mob on this holding.' }, { status: 404, headers: PRIVATE_JSON })
    }

    const result = await planMove({
      farmId: Number(ownedHerd.farm_id),
      herdId,
      toFieldId,
      reason: String(request.get('reason') ?? 'rotation').trim(),
    })

    if (wantsHtml(request))
      return seeOther(result.ok ? '/dashboard/herding?ok=planned' : '/dashboard/herding?e=plan', request)

    if (!result.ok)
      return Response.json({ success: false, message: result.error }, { status: result.status ?? 422, headers: PRIVATE_JSON })

    return Response.json({ data: result.move }, { status: 201, headers: PRIVATE_JSON })
  },
})
