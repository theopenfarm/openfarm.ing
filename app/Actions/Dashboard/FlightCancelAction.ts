import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

/**
 * Call off a scheduled flight across any holding owned by the signed-in farmer.
 *
 * Uses an atomic guarded UPDATE (`WHERE status = 'scheduled'`) returning `id`
 * so a flight that launched mid-request returns `?e=notfound` instead of
 * falsely reporting cancellation.
 */
export default new Action({
  name: 'FlightCancelAction',
  description: 'Cancel one of the farmer’s scheduled flights',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('flight-cancel', 30).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return seeOther('/login', request)

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return seeOther('/dashboard?e=noholding', request)

    const flightId = holdingId(request.get('flight_id'))
    if (flightId === null)
      return seeOther('/dashboard/flights?e=unknown', request)

    const cancelled = await db.updateTable('missions')
      .set({
        status: 'weather_cancelled',
        cancellation_reason: 'Called off from the dashboard.',
      })
      .where('id', '=', flightId)
      .where('farm_id', 'in', ownedIds)
      .where('status', '=', 'scheduled')
      .returning(['id'])
      .executeTakeFirst()

    if (!cancelled)
      return seeOther('/dashboard/flights?e=notfound', request)

    return seeOther('/dashboard/flights?ok=cancelled', request)
  },
})
