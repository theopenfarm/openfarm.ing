import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Farm from '../Models/Farm'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { securityOverviewFor } from '../Support/security/incidents'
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
    const farms = await Farm.all() as any[]
    let totalWarnings = 0
    let criticalCount = 0

    for (const farm of farms) {
      if (!farm?.id)
        continue
      const overview = await securityOverviewFor(Number(farm.id))
      const warnings = auditSecurityExpiries(overview)
      totalWarnings += warnings.length
      criticalCount += warnings.filter(w => w.severity === 'critical').length
      for (const w of warnings)
        log.warn(`[security-expiry] farm ${farm.id} (${w.severity}): ${w.message}`)
    }

    recordScheduledJobHeartbeat('CheckSecurityExpiries', 'ok', `${totalWarnings} warning(s)`)
    return { totalWarnings, criticalCount }
  },
})
