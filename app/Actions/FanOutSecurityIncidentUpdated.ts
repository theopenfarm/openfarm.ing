import { Action } from '@stacksjs/actions'
import { fanOutSecurityEvent } from '../Listeners/FanOutSecurityIncident'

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
    const eventName = status === 'escalated'
      ? 'incident.escalated'
      : status === 'resolved'
        ? 'incident.resolved'
        : status === 'dismissed'
          ? 'incident.dismissed'
          : 'incident.updated'
    await fanOutSecurityEvent(eventName, payload)
    return { ok: true }
  },
})
