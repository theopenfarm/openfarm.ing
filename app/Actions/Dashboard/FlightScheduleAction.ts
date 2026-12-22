import { readPlannedDays, scheduleFlight } from '../../Support/flight-scheduling'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { isUniqueViolation } from '@stacksjs/orm'
import { rateLimit } from '@stacksjs/router'
import FarmCapability from '../../Models/FarmCapability'
import Field from '../../Models/Field'
import Mission from '../../Models/Mission'
import { requiresVisit } from '../../Support/capabilities'
import { features } from '../../Support/content/features'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, withFarmQuery } from '../../Support/formResponse'
import { holdingsForAction, reachCovers } from '../../Support/holding-request'
import { isoToWallDay } from '../../Support/local-time'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

/**
 * Put one flight on the schedule, outside the cadence.
 *
 * Authorizes across every holding and field this person may fly, refuses
 * archived/fallow fields, and enforces field-level scope on visit-gated
 * capabilities so an approval for Field A cannot schedule flights over Field B.
 */
export default new Action({
  name: 'FlightScheduleAction',
  description: 'Schedule one flight over one of the farmer’s fields',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('flight-schedule', 30).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return seeOther('/login', request)

    const access = await holdingsForAction(request, farmer, 'flights:write')
    if (!access.ok)
      return seeOther('/dashboard?e=noholding', request)
    const redirectFarmId = access.requestedFarmId

    const purpose = String(request.get('purpose') ?? '').trim()
    const disallowedAdHoc = new Set(['automated-herding', 'sustainability-dashboard', 'field-assistant'])
    if (!features.some(feature => feature.slug === purpose) || disallowedAdHoc.has(purpose))
      return seeOther(withFarmQuery('/dashboard/flights?e=unknown', redirectFarmId), request)

    const planned = readPlannedDays(request.get('planned_from'), request.get('planned_until'), isoToWallDay(new Date().toISOString()))
    if (!planned)
      return seeOther(withFarmQuery('/dashboard/flights?e=date', redirectFarmId), request)

    const fieldId = holdingId(request.get('field_id'))
    const field = fieldId
      ? await Field
          .where('id', fieldId)
          .whereIn('farm_id', access.reach.map(holding => holding.id))
          .where('status', 'active')
          .first()
      : null

    if (!field?.id || !reachCovers(access.reach, Number(field.farm_id), Number(field.id)))
      return seeOther(withFarmQuery('/dashboard/flights?e=field', redirectFarmId), request)

    const fieldFarmId = Number((field as any).farm_id)

    if (requiresVisit(purpose)) {
      const approvals = await FarmCapability
        .where('farm_id', fieldFarmId)
        .where('feature_slug', purpose)
        .where('status', 'active')
        .get() as any[]

      const coversField = approvals.some(
        row => row.field_id == null || Number(row.field_id) === Number(field.id),
      )
      if (!coversField)
        return seeOther(withFarmQuery('/dashboard/flights?e=approval', fieldFarmId), request)
    }

    const waiting = await Mission
      .where('field_id', Number(field.id))
      .where('purpose', purpose)
      .where('status', 'scheduled')
      .first()

    if (waiting?.id) {
      if (!planned.from)
        return seeOther(withFarmQuery('/dashboard/flights?ok=already', fieldFarmId), request)
      // One flight per field and purpose waits at a time, often booked by the
      // cadence without a day: the day given now belongs to that flight.
      const dated = await db.updateTable('missions')
        .set({ planned_from: planned.from, planned_until: planned.until, updated_at: new Date().toISOString() })
        .where('id', '=', Number(waiting.id)).where('farm_id', '=', fieldFarmId).where('status', '=', 'scheduled')
        .returning(['id']).executeTakeFirst()
      return seeOther(withFarmQuery(dated ? '/dashboard/flights?ok=dated' : '/dashboard/flights?e=notfound', fieldFarmId), request)
    }

    try {
      const created = await scheduleFlight(fieldFarmId, Number(field.id), purpose, 'Requested from the dashboard.', undefined, undefined, planned)
      if (!created)
        return seeOther(withFarmQuery('/dashboard/flights?e=field', fieldFarmId), request)
    }
    catch (error) {
      if (isUniqueViolation(error))
        return seeOther(withFarmQuery('/dashboard/flights?ok=already', fieldFarmId), request)
      throw error
    }

    return seeOther(withFarmQuery('/dashboard/flights?ok=scheduled', fieldFarmId), request)
  },
})
