import { Action } from '@stacksjs/actions'
import { fanOutSecurityEvent } from '../Support/security/fanout'

/**
 * Operational event listener for `securityincident:created`.
 */
export default new Action({
  name: 'FanOutSecurityIncident',
  description: 'Fan out newly created security incidents to the holding\'s live stream, webhooks and alert emails',

  async handle(payload: Record<string, unknown> | undefined) {
    if (!payload)
      return { ok: true }
    await fanOutSecurityEvent('incident.created', payload, { later: true })
    return { ok: true }
  },
})
