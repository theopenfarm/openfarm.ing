import type { WebhookEventType } from '../Support/integrations/webhooks'
import { Action } from '@stacksjs/actions'
import { inBackground } from '../Support/background'
import { markIncidentNotificationsReadForHolding } from '../Support/notifications/inbox'
import { fanOutSecurityEvent } from '../Support/security/fanout'

const STATUS_EVENTS: Record<string, WebhookEventType> = {
  escalated: 'incident.escalated',
  resolved: 'incident.resolved',
  dismissed: 'incident.dismissed',
}

/**
 * Operational event listener for `securityincident:updated`.
 */
export default new Action({
  name: 'FanOutSecurityIncidentUpdated',
  description: 'Fan out security incident status transitions to holding SSE streams and signed webhooks',

  async handle(payload: Record<string, unknown> | undefined) {
    if (!payload)
      return { ok: true }
    const status = String(payload.status ?? '')
    const changed = payload.previous_status !== undefined && payload.previous_status !== status
    const event = changed ? STATUS_EVENTS[status] : undefined
    if (event) {
      if (event === 'incident.resolved' || event === 'incident.dismissed') {
        const farmId = Number(payload.farm_id ?? payload.farmId ?? 0)
        const incidentId = Number(payload.id ?? 0)
        if (farmId > 0 && incidentId > 0)
          inBackground(`auto-read incident notifications #${incidentId}`, () => markIncidentNotificationsReadForHolding(farmId, incidentId))
      }
      await fanOutSecurityEvent(event, payload, { later: true })
      return { ok: true }
    }
    // Anything else (a legal hold, a purge, a note) says only that the record
    // changed, so a stale status is not announced again as if it were news.
    const { id, farm_id, threat_kind, severity, purged_at, updated_at } = payload
    await fanOutSecurityEvent('incident.updated', { id, farm_id, threat_kind, severity, status: payload.status, purged_at, updated_at }, { later: true })
    return { ok: true }
  },
})
