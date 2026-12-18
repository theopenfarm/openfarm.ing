import { Action } from '@stacksjs/actions'
import { fanOutSecurityEvent } from '../Listeners/FanOutSecurityIncident'

/**
 * Operational event listener for `securityincident:created`,
 * `securityincident:updated`, and `perimeterzone:updated`.
 */
export default new Action({
  name: 'FanOutSecurityIncident',
  description: 'Fan out security incident and perimeter mode changes to holding SSE streams and signed webhooks',

  async handle(payload: Record<string, unknown> | undefined) {
    if (!payload)
      return { ok: true }
    const status = String(payload.status ?? '')
    const eventName = payload.security_mode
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
    await fanOutSecurityEvent(eventName, payload)
    return { ok: true }
  },
})
