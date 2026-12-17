import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Herd from '../../Models/Herd'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { assessPreflightWelfare, envelopeFor } from '../../Support/herding/envelope'
import { envelopeContextForHerd, parseWeatherFromRequest } from '../../Support/herding/moves'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/preflight`
 *
 * Dry-run pre-flight welfare check (THI heat stress, wind, footing, light,
 * birthing window, and horse habituation) returning the resolved envelope and
 * any blocking reasons or advisories before planning or authorising.
 */
export default new Action({
  name: 'HerdingPreflightAction',
  description: 'Evaluate pre-flight livestock welfare gates for one mob and weather snapshot',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-preflight', 60).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const herdId = holdingId(request.get('herd_id'))
    if (herdId === null)
      return Response.json({ success: false, message: 'Valid mob ID is required.' }, { status: 422, headers: PRIVATE_JSON })

    const herd = await Herd.where('id', herdId).whereIn('farm_id', ownedIds).first() as any
    if (!herd?.id)
      return Response.json({ success: false, message: 'No such mob on this holding.' }, { status: 404, headers: PRIVATE_JSON })

    const weather = parseWeatherFromRequest(key => request.get(key))

    const context = envelopeContextForHerd(herd, weather)
    const envelope = envelopeFor(herd.pressure_profile, context)
    const preflight = assessPreflightWelfare(envelope, context)

    return Response.json({ data: { preflight, envelope } }, { headers: PRIVATE_JSON })
  },
})
