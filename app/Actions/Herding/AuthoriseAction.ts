import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { authoriseMove, moveWeather, parseWeatherFromRequest } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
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
        ? seeOther(withFarmQuery('/dashboard/herding?e=authorise', redirectFarmId), request)
        : Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const weather = parseWeatherFromRequest(key => request.get(key))
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })
    // Read here because an idempotency key runs the authorisation inside a transaction.
    const reading = await moveWeather(ownedIds, moveId, weather)

    const execute = async (): Promise<Response> => {
      const result = await authoriseMove(ownedIds, moveId, Number(farmer.id), new Date(), weather, reading)

      if (wantsHtml(request)) {
        const targetFarm = Number((result.move as { farm_id?: unknown } | undefined)?.farm_id ?? 0) || redirectFarmId
        if (result.ok)
          return seeOther(withFarmQuery('/dashboard/herding?ok=authorised', targetFarm), request)
        const errMsg = String(result.error ?? '').toLowerCase()
        const code = errMsg.includes('birthing') || errMsg.includes('calving')
          ? 'birthing'
          : errMsg.includes('rest')
            ? 'rest'
            : errMsg.includes('heat') || errMsg.includes('wind') || errMsg.includes('icy') || errMsg.includes('light') || errMsg.includes('habituation')
              ? 'welfare'
              : 'authorise'
        return seeOther(withFarmQuery(`/dashboard/herding?e=${code}`, targetFarm), request)
      }

      if (!result.ok)
        return Response.json({ success: false, message: result.error, warnings: result.warnings ?? [] }, { status: result.status ?? 409, headers: PRIVATE_JSON })

      return Response.json({ data: result.move, warnings: result.warnings ?? [] }, { headers: PRIVATE_JSON })
    }

    return await runWithIdempotency({
      scope: `herding-authorise:${farmer.id}:${moveId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { moveId, weather },
      execute,
    })
  },
})
