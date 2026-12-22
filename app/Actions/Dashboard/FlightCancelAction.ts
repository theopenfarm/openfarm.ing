import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, withFarmQuery } from '../../Support/formResponse'
import { holdingsForAction, reachCovers } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

/**
 * Call off a scheduled flight on any holding this person may fly.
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

    const access = await holdingsForAction(request, farmer, 'flights:write')
    if (!access.ok)
      return seeOther('/dashboard?e=noholding', request)
    const redirectFarmId = access.requestedFarmId

    const flightId = holdingId(request.get('flight_id'))
    if (flightId === null)
      return seeOther(withFarmQuery('/dashboard/flights?e=unknown', redirectFarmId), request)

    const flight = await db.selectFrom('missions').select(['farm_id', 'field_id']).where('id', '=', flightId).executeTakeFirst()
    if (!flight || !reachCovers(access.reach, Number(flight.farm_id), Number(flight.field_id)))
      return seeOther(withFarmQuery('/dashboard/flights?e=notfound', redirectFarmId), request)

    const cancelled = await db.updateTable('missions')
      .set({
        status: 'cancelled', updated_at: new Date().toISOString(),
        cancellation_reason: 'Called off from the dashboard.',
      })
      .where('id', '=', flightId)
      .where('farm_id', '=', Number(flight.farm_id))
      .where('status', '=', 'scheduled')
      .returning(['id'])
      .executeTakeFirst()

    if (!cancelled)
      return seeOther(withFarmQuery('/dashboard/flights?e=notfound', redirectFarmId), request)

    return seeOther(withFarmQuery('/dashboard/flights?ok=cancelled', Number(flight.farm_id)), request)
  },
})
