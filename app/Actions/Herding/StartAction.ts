import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { summarizeEasaOccurrences } from '../../Support/fleet/easa-occurrence'
import { launchHold } from '../../Support/fleet/flight-blackbox'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { launchWeather, parseWeatherFromRequest, startMove } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { buildHerdMoveActivityState, publishLiveActivityUpdate } from '../../Support/notifications/live-activity'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { securityOverviewFor } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/{id}/start`
 *
 * Dispatch an authorised herding move into `flying`, refusing if the human
 * authorisation window has lapsed or the aircraft is grounded.
 */
export default new Action({
  name: 'HerdingStartAction',
  description: 'Start an authorised herding move within its open window',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-start', 30).per('minute')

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
    /** Back to the herding page of the holding the form was on. */
    const back = (answer: string) => seeOther(withFarmQuery(`/dashboard/herding?${answer}`, requestedFarmId && ownedIds.includes(requestedFarmId) ? requestedFarmId : null), request)

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null)
      return wantsHtml(request) ? back('e=start') : Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const missionRaw = request.get('mission_id')
    const missionId = missionRaw == null || missionRaw === '' ? undefined : holdingId(missionRaw)
    if (missionId === null)
      return Response.json({ success: false, message: 'Invalid mission ID.' }, { status: 422, headers: PRIVATE_JSON })

    const aircraftSerial = String(request.get('aircraft_serial') ?? '').trim().slice(0, 64)
    const weather = parseWeatherFromRequest(key => request.get(key))
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })
    // Read here because an idempotency key runs the start inside a transaction.
    const reading = await launchWeather(ownedIds, moveId, weather)
    return await runWithIdempotency({
      scope: `herding-start:${farmer.id}:${moveId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { moveId, missionId: missionId ?? null, aircraftSerial, ...(weather ? { weather } : {}) },
      execute: async () => {
        const move = await db.selectFrom('herd_moves').select(['farm_id']).where('id', '=', moveId).where('farm_id', 'in', ownedIds).executeTakeFirst()
        const moveFarmId = move ? Number(move.farm_id) : null
        const hold = moveFarmId !== null ? launchHold(moveFarmId, aircraftSerial) : null
        if (hold)
          return wantsHtml(request) ? back(hold.status === 422 ? 'e=start_serial' : 'e=start_grounded') : Response.json({ success: false, message: hold.message }, { status: hold.status, headers: PRIVATE_JSON })
        if (moveFarmId !== null) {
          const occ = summarizeEasaOccurrences(moveFarmId)
          if (occ.overdue72hCount > 0) {
            const msg = `Reg. (EU) 376/2014: ${occ.overdue72hCount} mandatory aviation occurrence(s) overdue past 72-hour ECCAIRS 2 deadline.`
            return wantsHtml(request) ? back('e=start_grounded') : Response.json({ success: false, message: msg }, { status: 409, headers: PRIVATE_JSON })
          }
          const overview = await securityOverviewFor(moveFarmId)
          if (overview.permit.soraPermitRef && !overview.permit.soraValid) {
            const msg = 'EASA Specific Category SORA permit has expired; aerial herding dispatch is blocked until renewed.'
            return wantsHtml(request) ? back('e=start_grounded') : Response.json({ success: false, message: msg }, { status: 409, headers: PRIVATE_JSON })
          }
        }

        const result = await startMove(ownedIds, moveId, missionId, new Date(), weather, reading)
        if (result.ok && result.move && moveFarmId !== null) {
          const mv = result.move as unknown as Record<string, unknown>
          const state = buildHerdMoveActivityState({
            farmId: moveFarmId,
            moveId,
            herdName: String(mv.herdName ?? mv.herd_name ?? `Herd #${mv.herdId ?? mv.herd_id ?? moveId}`),
            fromField: String(mv.fromFieldName ?? mv.from_field_name ?? 'origin'),
            toField: String(mv.toFieldName ?? mv.to_field_name ?? 'destination'),
            headCount: Number(mv.headBefore ?? mv.head_before ?? 0),
            status: 'flying',
            startedAt: typeof mv.startedAt === 'string' ? mv.startedAt : new Date().toISOString(),
          })
          void publishLiveActivityUpdate({
            farmId: moveFarmId,
            kind: 'herd_move',
            entityId: String(moveId),
            title: `Herding drive #${moveId}`,
            href: `/dashboard/herding?farm=${moveFarmId}`,
            event: 'update',
            state,
          }).catch(() => {})
        }
        if (wantsHtml(request))
          return back(result.ok ? 'ok=started' : /wind|temperature|humidity|heat|light|icy/i.test(result.error ?? '') ? 'e=welfare' : 'e=start')
        if (!result.ok)
          return Response.json({ success: false, message: result.error }, { status: result.status ?? 409, headers: PRIVATE_JSON })

        return Response.json({ data: result.move }, { headers: PRIVATE_JSON })
      },
    })
  },
})
