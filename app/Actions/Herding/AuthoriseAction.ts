import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { authoriseMove, parseWeatherFromRequest } from '../../Support/herding/moves'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/{id}/authorise`
 *
 * Authorise a planned move across any holding owned by the signed-in farmer.
 */
export default new Action({
  name: 'HerdingAuthoriseAction',
  description: 'Authorise one planned herding move',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-authorise', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0) {
      return wantsHtml(request)
        ? seeOther('/dashboard?e=noholding', request)
        : Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null) {
      return wantsHtml(request)
        ? seeOther('/dashboard/herding?e=authorise', request)
        : Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const weather = parseWeatherFromRequest(key => request.get(key))
    const result = await authoriseMove(ownedIds, moveId, Number(farmer.id), new Date(), weather)

    if (wantsHtml(request)) {
      if (result.ok)
        return seeOther('/dashboard/herding?ok=authorised', request)
      const errMsg = String(result.error ?? '').toLowerCase()
      const code = errMsg.includes('birthing') || errMsg.includes('calving')
        ? 'birthing'
        : errMsg.includes('rest')
          ? 'rest'
          : errMsg.includes('heat') || errMsg.includes('wind') || errMsg.includes('icy') || errMsg.includes('light') || errMsg.includes('habituation')
            ? 'welfare'
            : 'authorise'
      return seeOther(`/dashboard/herding?e=${code}`, request)
    }

    if (!result.ok)
      return Response.json({ success: false, message: result.error, warnings: result.warnings ?? [] }, { status: result.status ?? 409, headers: PRIVATE_JSON })

    return Response.json({ data: result.move, warnings: result.warnings ?? [] }, { headers: PRIVATE_JSON })
  },
})
