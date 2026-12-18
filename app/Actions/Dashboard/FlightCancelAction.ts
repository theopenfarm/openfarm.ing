import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, withFarmQuery } from '../../Support/formResponse'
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

    const requestedFarmId = holdingId(request.get('farm_id') ?? request.get('farm'))
    const redirectFarmId = requestedFarmId && ownedIds.includes(requestedFarmId) ? requestedFarmId : null

    const flightId = holdingId(request.get('flight_id'))
    if (flightId === null)
      return seeOther(withFarmQuery('/dashboard/flights?e=unknown', redirectFarmId), request)

    const cancelled = await db.updateTable('missions')
      .set({
        status: 'cancelled', updated_at: new Date().toISOString(),
        cancellation_reason: 'Called off from the dashboard.',
      })
      .where('id', '=', flightId)
      .where('farm_id', 'in', ownedIds)
      .where('status', '=', 'scheduled')
      .returning(['id', 'farm_id'])
      .executeTakeFirst() as { id?: unknown, farm_id?: unknown } | undefined

    if (!cancelled)
      return seeOther(withFarmQuery('/dashboard/flights?e=notfound', redirectFarmId), request)

    const targetFarmId = Number(cancelled.farm_id ?? 0) || redirectFarmId
    return seeOther(withFarmQuery('/dashboard/flights?ok=cancelled', targetFarmId), request)
  },
})
