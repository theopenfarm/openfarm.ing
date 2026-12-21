import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import type { SecurityPosture } from '../Support/security/incidents'
import { securityPostures } from '../Support/security/incidents'
import { auditSecurityExpiries } from '../Support/security/insurance'

/**
 * Daily proactive watchdog checking SORA permit expiry countdowns (30/7/1 days),
 * low sensor/UPS batteries (< 25%), and offline perimeter nodes across holdings.
 */
export default new Job({
  name: 'CheckSecurityExpiries',
  description: 'Audit SORA permit expiries and low sensor batteries across holdings',
  queue: 'default',
  tries: 2,
  backoff: 30,

  async handle() {
    // One read for every holding's sensors and permit, instead of a full
    // console overview (incidents, passes, zone) per holding.
    let postures: Map<number, SecurityPosture>
    try {
      postures = await securityPostures()
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[security-expiry] failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('CheckSecurityExpiries', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      throw error
    }

    let totalWarnings = 0
    let criticalCount = 0
    for (const [farmId, posture] of postures) {
      const warnings = auditSecurityExpiries(posture)
      totalWarnings += warnings.length
      criticalCount += warnings.filter(w => w.severity === 'critical').length
      for (const w of warnings)
        log.warn(`[security-expiry] farm ${farmId} (${w.severity}): ${w.message}`)
    }

    recordScheduledJobHeartbeat('CheckSecurityExpiries', 'ok', `${totalWarnings} warning(s) across ${postures.size} holding(s)`)
    return { totalWarnings, criticalCount, holdingsAudited: postures.size }
  },
})
