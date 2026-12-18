import { Action } from '@stacksjs/actions'
import { fanOutSecurityEvent } from '../Listeners/FanOutSecurityIncident'

/**
 * Operational event listener for `perimeterzone:updated`.
 */
export default new Action({
  name: 'FanOutPerimeterZoneUpdated',
  description: 'Fan out perimeter security mode and zone updates to holding SSE streams and signed webhooks',

  async handle(payload: Record<string, unknown> | undefined) {
    if (!payload)
      return { ok: true }
    await fanOutSecurityEvent('security.mode_changed', payload)
    return { ok: true }
  },
})
