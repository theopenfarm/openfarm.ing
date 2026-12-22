import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Herd from '../../Models/Herd'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { planMove, parseWeatherFromRequest } from '../../Support/herding/moves'
import { vec } from '../../Support/herding/geometry'
import { readDriveWeather } from '../../Support/herding/weather'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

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

    const herdId = holdingId(request.get('herd_id'))
    const toFieldId = holdingId(request.get('to_field_id'))
    if (herdId === null || toFieldId === null) {
      return wantsHtml(request)
        ? seeOther(withFarmQuery('/dashboard/herding?e=plan', redirectFarmId), request)
        : Response.json({ success: false, message: 'Valid mob and destination block IDs are required.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const ownedHerd = await Herd.where('id', herdId).whereIn('farm_id', ownedIds).first() as any
    if (!ownedHerd?.id) {
      return wantsHtml(request)
        ? seeOther(withFarmQuery('/dashboard/herding?e=plan', redirectFarmId), request)
        : Response.json({ success: false, message: 'No such mob on this holding.' }, { status: 404, headers: PRIVATE_JSON })
    }

    const targetFarmId = Number(ownedHerd.farm_id) || redirectFarmId
    const gx = request.get('gate_x')
    const gy = request.get('gate_y')
    const hasGx = gx != null && String(gx).trim() !== ''
    const hasGy = gy != null && String(gy).trim() !== ''
    let gate: ReturnType<typeof vec> | undefined
    if (hasGx || hasGy) {
      const xNum = Number(gx)
      const yNum = Number(gy)
      if (!hasGx || !hasGy || !Number.isFinite(xNum) || !Number.isFinite(yNum) || xNum < 0 || xNum > 1 || yNum < 0 || yNum > 1) {
        return wantsHtml(request)
          ? seeOther(withFarmQuery('/dashboard/herding?e=plan', targetFarmId), request)
          : Response.json({ success: false, message: 'Gate coordinates gate_x and gate_y must be finite numbers in [0, 1].' }, { status: 422, headers: PRIVATE_JSON })
      }
      gate = vec(xNum, yNum)
    }
    const weather = parseWeatherFromRequest(key => request.get(key))
    const rawFleetMode = String(request.get('fleet_mode') ?? 'single').trim().toLowerCase()
    const fleetMode: 'single' | 'brace' = rawFleetMode === 'brace' ? 'brace' : 'single'
    const reason = String(request.get('reason') ?? 'rotation').trim()
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })
    // Read here because an idempotency key runs the plan inside a transaction.
    const reading = await readDriveWeather(ownedHerd.field_id, weather)

    return await runWithIdempotency({
      scope: `herding-plan:${farmer.id}:${herdId}:${toFieldId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { herdId, toFieldId, reason, gate, weather, fleetMode },
      execute: async () => {
        const result = await planMove({
          farmId: Number(ownedHerd.farm_id),
          herdId,
          toFieldId,
          reason,
          gate,
          weather,
          reading,
          fleetMode,
        })

        if (wantsHtml(request)) {
          if (result.ok)
            return seeOther(withFarmQuery('/dashboard/herding?ok=planned', targetFarmId), request)
          const errMsg = String(result.error ?? '').toLowerCase()
          const code = errMsg.includes('birthing') || errMsg.includes('calving')
            ? 'birthing'
            : errMsg.includes('rest')
              ? 'rest'
              : errMsg.includes('heat') || errMsg.includes('wind') || errMsg.includes('icy') || errMsg.includes('light') || errMsg.includes('habituation')
                ? 'welfare'
                : 'plan'
          return seeOther(withFarmQuery(`/dashboard/herding?e=${code}`, targetFarmId), request)
        }

        if (!result.ok)
          return Response.json({ success: false, message: result.error, warnings: result.warnings ?? [] }, { status: result.status ?? 422, headers: PRIVATE_JSON })

        return Response.json({ data: result.move, warnings: result.warnings ?? [] }, { status: 201, headers: PRIVATE_JSON })
      },
    })
  },
})
