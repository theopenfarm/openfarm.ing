import { log } from '@stacksjs/logging'
import { dispatchHoldingWebhookEvent } from '../Support/integrations/webhooks'
import { publishHoldingEvent } from '../Support/realtime/stream-hub'

/**
 * Fans out security incident, mode-switch, and emergency-halt events to:
 * 1. Live holding-scoped SSE console subscribers
 * 2. Signed, SSRF-guarded outbound webhooks (VdS control room / FMIS)
 * 3. Structured audit logging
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

export default async function handle(payload: Record<string, unknown>): Promise<void> {
  const status = String(payload?.status ?? '')
  const eventName = payload?.security_mode
    ? 'security.mode_changed'
    : status === 'escalated'
      ? 'incident.escalated'
      : status === 'resolved'
        ? 'incident.resolved'
        : status === 'dismissed'
          ? 'incident.dismissed'
          : status === 'verifying'
            ? 'incident.updated'
            : 'incident.created'
  await fanOutSecurityEvent(eventName, payload ?? {})
}
