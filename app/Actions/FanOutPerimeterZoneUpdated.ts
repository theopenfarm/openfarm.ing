import { Action } from '@stacksjs/actions'
import { fanOutSecurityEvent } from '../Support/security/fanout'

/**
 * Operational event listener for `perimeterzone:updated`.
 */
export default new Action({
  name: 'FanOutPerimeterZoneUpdated',
  description: 'Fan out perimeter security mode and zone updates to holding SSE streams and signed webhooks',

  async handle(payload: Record<string, unknown> | undefined) {
    if (!payload)
      return { ok: true }
    const prevMode = payload.previous_security_mode ?? payload.old_security_mode
    const nextMode = payload.security_mode
    const modeChanged = payload.mode_changed === true
      || (nextMode !== undefined && prevMode !== undefined && String(prevMode) !== String(nextMode))
      || (nextMode !== undefined && prevMode === undefined && Object.keys(payload).every(k => ['id', 'farm_id', 'security_mode', 'updated_at'].includes(k)))
    await fanOutSecurityEvent(modeChanged ? 'security.mode_changed' : 'perimeter.zone_updated', payload, { later: true })
    return { ok: true }
  },
})
