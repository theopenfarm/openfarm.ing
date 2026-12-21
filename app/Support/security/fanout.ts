import { log } from '@stacksjs/logging'
import { dispatchHoldingWebhookEvent } from '../integrations/webhooks'
import { publishHoldingEvent } from '../realtime/stream-hub'

/**
 * Fans a holding's security events (incidents, mode switches, emergency
 * halts, overdue lone workers, aborted herd moves) out to:
 * 1. the holding's live console stream, every event;
 * 2. its signed, SSRF-guarded webhooks (control room, FMIS), only for the
 *    events that need someone to act: a halt, a mode switch, an overdue
 *    worker, an aborted move, or a high, critical or escalated incident.
 *
 * Called by the `FanOut*` actions that app/Events.ts names.
 */
export async function fanOutSecurityEvent(
  eventName: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const farmId = Number(payload.farm_id ?? payload.farmId ?? 0)
  if (!Number.isSafeInteger(farmId) || farmId <= 0)
    return

  publishHoldingEvent(farmId, eventName, payload)

  const severity = String(payload.severity ?? '').toLowerCase()
  const shouldWebhook = eventName === 'emergency.halt'
    || eventName === 'security.mode_changed'
    || eventName === 'lone_worker.overdue'
    || eventName === 'herd_move.aborted'
    || severity === 'high'
    || severity === 'critical'
    || String(payload.status ?? '') === 'escalated'

  if (shouldWebhook) {
    try {
      await dispatchHoldingWebhookEvent(farmId, eventName, payload)
    }
    catch (error) {
      log.warn(`[security-fanout] webhook dispatch failed for farm ${farmId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
