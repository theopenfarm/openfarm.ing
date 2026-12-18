import { Action } from '@stacksjs/actions'
import { fanOutSecurityEvent } from '../Listeners/FanOutSecurityIncident'

/**
 * Operational event listener for `securityincident:created`.
 */
export default new Action({
  name: 'FanOutSecurityIncident',
  description: 'Fan out newly created security incidents to holding SSE streams and signed webhooks',

  async handle(payload: Record<string, unknown> | undefined) {
    if (!payload)
      return { ok: true }
    const status = String(payload.status ?? '')
    const eventName = status === 'escalated' ? 'incident.escalated' : 'incident.created'
    await fanOutSecurityEvent(eventName, payload)
    return { ok: true }
  },
})
