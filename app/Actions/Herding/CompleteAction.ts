import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { completeMove, reconcileMove } from '../../Support/herding/moves'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { buildHerdMoveActivityState, publishLiveActivityUpdate } from '../../Support/notifications/live-activity'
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
      return wantsHtml(request) ? back('e=finish') : Response.json({ success: false, message: 'Invalid move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const isPresent = (raw: unknown): boolean => raw != null && String(raw).trim() !== ''
    const num = (key: string): number => {
      const raw = request.get(key)
      return (typeof raw === 'string' || typeof raw === 'number') && isPresent(raw) ? Number(raw) : Number.NaN
    }
    const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null })
    if (isPresent(request.get('confirmed_field_id')) || isPresent(request.get('confirmed_head'))) {
      const recount = {
        fieldId: isPresent(request.get('confirmed_field_id')) ? num('confirmed_field_id') : null,
        head: num('confirmed_head'),
        noneLeft: ['1', 'true', 'on'].includes(String(request.get('confirmed_none') ?? '').trim().toLowerCase()),
      }
      return await runWithIdempotency({
        scope: `herding-recount:${farmer.id}:${moveId}`,
        owner: { userId: farmer.id },
        key: idemKey,
        payload: { moveId, ...recount },
        execute: async () => {
          const result = await reconcileMove(ownedIds, moveId, recount.fieldId, recount.head, Number(farmer.id), recount.noneLeft)
          if (wantsHtml(request))
            return back(!result.ok ? 'e=recount' : recount.head === 0 ? 'ok=recounted_none' : 'ok=recounted')
          return Response.json(result, { status: result.status ?? 200, headers: PRIVATE_JSON })
        },
      })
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
      easeOffs: num('ease_offs'),
      speakerCues: isPresent(request.get('speaker_cues')) ? num('speaker_cues') : undefined,
      observedFlightZoneM: isPresent(request.get('observed_flight_zone_m')) ? num('observed_flight_zone_m') : undefined,
      headAfter: num('head_after'),
      stragglers: num('head_stragglers'),
      batteryEndPct: isPresent(batteryRaw) ? num('battery_end_pct') : undefined,
      reliefSwaps: isPresent(reliefRaw) ? num('relief_swaps') : undefined,
      summary: isPresent(summaryRaw) ? String(summaryRaw).trim() : undefined,
    }
    return await runWithIdempotency({
      scope: `herding-complete:${farmer.id}:${moveId}`,
      owner: { userId: farmer.id },
      key: idemKey,
      payload: { moveId, ...payload },
      execute: async () => {
        const result = await completeMove(ownedIds, moveId, payload)
        if (result.ok && result.move) {
          const mv = result.move as unknown as Record<string, unknown>
          const mvFarmId = Number(mv.farmId ?? mv.farm_id ?? 0)
          if (mvFarmId > 0) {
            const state = buildHerdMoveActivityState({
              farmId: mvFarmId,
              moveId,
              herdName: String(mv.herdName ?? mv.herd_name ?? `Herd #${mv.herdId ?? mv.herd_id ?? moveId}`),
              fromField: String(mv.fromFieldName ?? mv.from_field_name ?? 'origin'),
              toField: String(mv.toFieldName ?? mv.to_field_name ?? 'destination'),
              headCount: Number(mv.headAfter ?? mv.head_after ?? payload.headAfter ?? 0),
              status: 'complete',
              startedAt: typeof mv.startedAt === 'string' ? mv.startedAt : null,
            })
            void publishLiveActivityUpdate({
              farmId: mvFarmId,
              kind: 'herd_move',
              entityId: String(moveId),
              title: `Herding drive #${moveId}`,
              href: `/dashboard/replay?move=${moveId}&farm=${mvFarmId}`,
              event: 'end',
              state,
            }).catch(() => {})
          }
        }

        if (wantsHtml(request))
          return back(!result.ok ? 'e=finish' : payload.stragglers > 0 ? 'ok=finished_missing' : 'ok=finished')
        if (!result.ok)
          return Response.json({ success: false, message: result.error }, { status: result.status ?? 409, headers: PRIVATE_JSON })

        return Response.json({ data: result.move }, { headers: PRIVATE_JSON })
      },
    })
  },
})
