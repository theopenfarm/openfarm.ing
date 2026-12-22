import { scheduleFlight } from '../../Support/flight-scheduling'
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
import { holdingsForAction, reachCovers } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export const NativeFlightScheduleAction = new Action({
  name: 'NativeFlightScheduleAction',
  description: 'Schedule a scouting or treatment flight from native apps',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('native-flight-schedule', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required to schedule flights.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'flights:write')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })

    const purpose = String(request.get('purpose') ?? '').trim()
    const disallowedAdHoc = new Set(['automated-herding', 'sustainability-dashboard', 'field-assistant'])
    if (!features.some(feature => feature.slug === purpose) || disallowedAdHoc.has(purpose))
      return Response.json({ ok: false, message: 'Unsupported flight capability.' }, { status: 422, headers: PRIVATE_JSON })

    const fieldId = holdingId(request.get('field_id'))
    const field = fieldId
      ? await Field.where('id', fieldId).whereIn('farm_id', access.reach.map(holding => holding.id)).where('status', 'active').first()
      : null

    if (!field?.id || !reachCovers(access.reach, Number(field.farm_id), Number(field.id)))
      return Response.json({ ok: false, message: 'Active field not found.' }, { status: 404, headers: PRIVATE_JSON })

    const fieldFarmId = Number((field as any).farm_id)
    if (requiresVisit(purpose)) {
      const approvals = await FarmCapability
        .where('farm_id', fieldFarmId)
        .where('feature_slug', purpose)
        .where('status', 'active')
        .get() as any[]

      const coversField = approvals.some(row => row.field_id == null || Number(row.field_id) === Number(field.id))
      if (!coversField)
        return Response.json({ ok: false, message: 'This capability requires an on-site approval first.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const waiting = await Mission
      .where('field_id', Number(field.id))
      .where('purpose', purpose)
      .where('status', 'scheduled')
      .first()

    if (waiting?.id)
      return Response.json({ ok: true, status: 'already', id: Number(waiting.id) }, { headers: PRIVATE_JSON })

    try {
      const created = await scheduleFlight(fieldFarmId, Number(field.id), purpose, 'Scheduled from Open Farming native app.')
      if (!created)
        return Response.json({ ok: false, message: 'Verify parcel, approval and pending work.' }, { status: 409, headers: PRIVATE_JSON })
      return Response.json({ ok: true, status: 'scheduled', id: Number((created as any)?.id ?? 0) }, { headers: PRIVATE_JSON })
    }
    catch (error) {
      if (isUniqueViolation(error))
        return Response.json({ ok: true, status: 'already' }, { headers: PRIVATE_JSON })
      throw error
    }
  },
})

export const NativeFlightCancelAction = new Action({
  name: 'NativeFlightCancelAction',
  description: 'Cancel a scheduled flight from native apps',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('native-flight-cancel', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required to cancel flights.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'flights:write')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })

    const flightId = holdingId(request.getParam('id') ?? request.get('mission_id'))
    if (flightId === null)
      return Response.json({ ok: false, message: 'Invalid flight id.' }, { status: 422, headers: PRIVATE_JSON })

    const flight = await db.selectFrom('missions').select(['farm_id', 'field_id']).where('id', '=', flightId).executeTakeFirst()
    if (!flight || !reachCovers(access.reach, Number(flight.farm_id), Number(flight.field_id)))
      return Response.json({ ok: false, message: 'Scheduled flight not found.' }, { status: 404, headers: PRIVATE_JSON })

    const cancelled = await db.updateTable('missions')
      .set({
        status: 'cancelled', updated_at: new Date().toISOString(),
        cancellation_reason: 'Called off from Open Farming native app.',
      })
      .where('id', '=', flightId)
      .where('farm_id', '=', Number(flight.farm_id))
      .where('status', '=', 'scheduled')
      .returning(['id'])
      .executeTakeFirst()

    if (!cancelled)
      return Response.json({ ok: false, message: 'Scheduled flight not found.' }, { status: 404, headers: PRIVATE_JSON })

    return Response.json({ ok: true, id: flightId, status: 'cancelled' }, { headers: PRIVATE_JSON })
  },
})

export default NativeFlightScheduleAction
