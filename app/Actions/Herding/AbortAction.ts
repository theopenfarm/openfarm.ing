import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { abortMove } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/{id}/abort`
 *
 * Stop a move across any holding owned by the signed-in farmer.
 */
export default new Action({
  name: 'HerdingAbortAction',
  description: 'Stop a herding move that is authorised or under way',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-abort', 240).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    // Not narrowed to the holding a request names: a stop reaches any drive this person may stop.
    const ownedIds = await farmIdsWithScope(farmer, 'herding:authorise', 'emergency:halt')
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
        ? seeOther(withFarmQuery('/dashboard/herding?e=abort', redirectFarmId), request)
        : Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const optNum = (key: string): number | undefined => {
      const raw = request.get(key)
      if (raw == null || raw === '')
        return undefined
      const v = Number(raw)
      return Number.isFinite(v) && v >= 0 ? v : undefined
    }
    const telemetry = {
      peakMobSpeedMs: optNum('peak_mob_speed_ms'),
      driveMinutes: optNum('drive_minutes'),
      closestApproachM: optNum('closest_approach_m'),
      peakAltitudeM: optNum('peak_altitude_m'),
      peakDistress: optNum('peak_distress'),
      peakReceivedSplDb: optNum('peak_received_spl_db'),
      easeOffs: optNum('ease_offs'),
      speakerCues: optNum('speaker_cues'),
      observedFlightZoneM: optNum('observed_flight_zone_m'),
      stragglers: optNum('head_stragglers'),
      batteryEndPct: optNum('battery_end_pct'),
      reliefSwaps: optNum('relief_swaps'),
    }
    const hasTelemetry = Object.values(telemetry).some(v => v !== undefined)

    // An empty reason is stored as the `stopped_manually` code.
    const reason = String(request.get('reason') ?? '').trim().slice(0, 300)
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })

    return await runWithIdempotency({
      scope: `herding-abort:${farmer.id}:${moveId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { moveId, reason, telemetry: hasTelemetry ? telemetry : null },
      // A stop that was refused a moment ago may be possible now, and must not be answered from memory.
      retryOn: [409],
      execute: async () => {
        const result = await abortMove(ownedIds, moveId, reason, new Date(), hasTelemetry ? telemetry : undefined)

        if (wantsHtml(request)) {
          const targetFarm = Number((result.move as { farm_id?: unknown } | undefined)?.farm_id ?? 0) || redirectFarmId
          return seeOther(withFarmQuery(result.ok ? '/dashboard/herding?ok=aborted' : '/dashboard/herding?e=abort', targetFarm), request)
        }

        if (!result.ok)
          return Response.json({ success: false, message: result.error }, { status: result.status ?? 409, headers: PRIVATE_JSON })

        return Response.json({ data: result.move }, { headers: PRIVATE_JSON })
      },
    })
  },
})
