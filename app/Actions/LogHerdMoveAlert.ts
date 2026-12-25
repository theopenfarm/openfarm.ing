import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { inBackground } from '../Support/background'
import { buildHerdMoveActivityState, publishLiveActivityUpdate } from '../Support/notifications/live-activity'
import { fanOutSecurityEvent } from '../Support/security/fanout'

interface HerdMoveEventPayload {
  id?: unknown
  farm_id?: unknown
  herd_id?: unknown
  status?: unknown
  abort_reason?: unknown
  started_at?: unknown
  mission_id?: unknown
  completed_at?: unknown
  head_stragglers?: unknown
  closest_approach_m?: unknown
  peak_received_spl_db?: unknown
  expires_at?: unknown
}

/**
 * Operational alert listener for `herdmove:updated`.
 *
 * Surfaces immediate structured alerts whenever a herding move is aborted
 * (requiring human intervention in the field), finishes with stragglers left
 * on the old block, or is authorised for dispatch.
 */
export default new Action({
  name: 'LogHerdMoveAlert',
  description: 'Log structured operational alerts for herding move status transitions',

  async handle(payload: HerdMoveEventPayload | undefined) {
    if (!payload)
      return { ok: true }

    const id = Number(payload.id ?? 0)
    const status = String(payload.status ?? '')
    const farmId = Number(payload.farm_id ?? 0)
    const herdId = Number(payload.herd_id ?? 0)

    if (farmId > 0 && id > 0 && (status === 'authorised' || status === 'flying' || status === 'complete' || status === 'aborted')) {
      const laStatus = status as 'authorised' | 'flying' | 'complete' | 'aborted'
      const ending = laStatus === 'complete' || laStatus === 'aborted'
      inBackground(`herd move live activity #${id}`, () => publishLiveActivityUpdate({
        farmId,
        kind: 'herd_move',
        entityId: String(id),
        title: `Herd drive #${id}`,
        href: laStatus === 'complete' ? `/dashboard/replay?move=${id}&farm=${farmId}` : `/dashboard/herding?farm=${farmId}`,
        state: buildHerdMoveActivityState({
          farmId,
          moveId: id,
          herdName: `Herd #${herdId || id}`,
          fromField: 'Origin block',
          toField: 'Target block',
          headCount: Number((payload as Record<string, unknown>).head_count ?? 0),
          status: laStatus,
          startedAt: payload.started_at ? String(payload.started_at) : null,
        }),
        event: ending ? 'end' : 'update',
        ...(laStatus === 'aborted' ? { alert: { title: 'Herding drive aborted', body: String(payload.abort_reason ?? 'Check mob location.') } } : {}),
      }))
    }

    if (status === 'aborted') {
      const reason = String(payload.abort_reason ?? 'No reason recorded.')
      log.warn(`[herding:alert] Move #${id} (farm ${farmId}, herd ${herdId}) ABORTED: ${reason}`)
      try {
        await fanOutSecurityEvent('herd_move.aborted', {
          farm_id: farmId,
          moveId: id,
          herdId,
          status,
          abortReason: reason,
          startedAt: payload.started_at ? String(payload.started_at) : null,
        }, { later: true })
      }
      catch (err) {
        log.warn(`[herding:alert] failed to fan out herd_move.aborted for move #${id}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    else if (status === 'complete') {
      const stragglers = Number(payload.head_stragglers ?? 0)
      if (stragglers > 0)
        log.warn(`[herding:alert] Move #${id} (farm ${farmId}, herd ${herdId}) completed with ${stragglers} straggler(s) left on origin block.`)
      else
        log.info(`[herding] Move #${id} (farm ${farmId}, herd ${herdId}) completed cleanly (closest ${payload.closest_approach_m ?? 0} m, peak ${payload.peak_received_spl_db ?? 0} dB).`)
      if (Number(payload.mission_id ?? 0) > 0) {
        try {
          await fanOutSecurityEvent('flight.completed', {
            farm_id: farmId,
            missionId: Number(payload.mission_id),
            moveId: id,
            herdId,
            completedAt: payload.completed_at ? String(payload.completed_at) : null,
          }, { later: true })
        }
        catch (err) {
          log.warn(`[herding:alert] failed to fan out flight.completed for move #${id}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    }
    else if (status === 'authorised') {
      log.info(`[herding] Move #${id} (farm ${farmId}, herd ${herdId}) authorised until ${String(payload.expires_at ?? '')}.`)
    }

    return { ok: true }
  },
})
