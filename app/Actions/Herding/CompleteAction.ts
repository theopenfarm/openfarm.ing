import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { completeMove } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `POST /api/herding/{id}/complete`
 *
 * Record the final welfare telemetry of a flying herding move, relocate the
 * herd onto the destination block, and update per-herd flight-zone calibration.
 */
export default new Action({
  name: 'HerdingCompleteAction',
  description: 'Complete a flying herding move with full welfare telemetry',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-complete', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const moveId = holdingId(request.getParam('id') ?? request.get('id'))
    if (moveId === null)
      return Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const isPresent = (raw: unknown): boolean => raw != null && String(raw).trim() !== ''
    const num = (key: string, fallback = 0): number => {
      const raw = request.get(key)
      if (!isPresent(raw))
        return fallback
      const value = Number(raw)
      return Number.isFinite(value) && value >= 0 ? value : fallback
    }

    const batteryRaw = request.get('battery_end_pct')
    const reliefRaw = request.get('relief_swaps')
    const summaryRaw = request.get('summary')
    const payload = {
      peakMobSpeedMs: num('peak_mob_speed_ms'),
      driveMinutes: num('drive_minutes'),
      closestApproachM: num('closest_approach_m'),
      peakAltitudeM: num('peak_altitude_m'),
      peakDistress: num('peak_distress'),
      peakReceivedSplDb: num('peak_received_spl_db'),
      easeOffs: Math.floor(num('ease_offs')),
      speakerCues: Math.floor(num('speaker_cues')),
      observedFlightZoneM: num('observed_flight_zone_m'),
      headAfter: Math.floor(num('head_after')),
      stragglers: Math.floor(num('head_stragglers')),
      batteryEndPct: isPresent(batteryRaw) ? num('battery_end_pct', 100) : undefined,
      reliefSwaps: isPresent(reliefRaw) ? Math.floor(num('relief_swaps')) : undefined,
      summary: isPresent(summaryRaw) ? String(summaryRaw).trim() : undefined,
    }
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })

    return await runWithIdempotency({
      scope: `herding-complete:${farmer.id}:${moveId}`,
      key: idemKey,
      payload: { moveId, ...payload },
      execute: async () => {
        const result = await completeMove(ownedIds, moveId, payload)

        if (!result.ok)
          return Response.json({ success: false, message: result.error }, { status: result.status ?? 409, headers: PRIVATE_JSON })

        return Response.json({ data: result.move }, { headers: PRIVATE_JSON })
      },
    })
  },
})
