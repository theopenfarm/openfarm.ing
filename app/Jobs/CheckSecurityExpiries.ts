import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { liveHoldings } from '../Support/holdings'
import { listFarmApiKeys } from '../Support/integrations/scoped-keys'
import { pauseWebhooksOfFormerMembers } from '../Support/integrations/webhook-creators'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { apiKeyNotices, expiryNotices, tellOwnerOnce } from '../Support/notifications/upkeep'
import type { SecurityPosture } from '../Support/security/incidents'
import { securityPostures } from '../Support/security/incidents'
import { auditSecurityExpiries } from '../Support/security/insurance'

/**
 * Daily proactive watchdog checking SORA permit expiry countdowns (30/7/1 days),
 * low sensor/UPS batteries (< 25%), and offline perimeter nodes across holdings.
 * The owner gets a permit, battery or API key warning by email, once at each stage.
 */
export default new Job({
  name: 'CheckSecurityExpiries',
  description: 'Audit SORA permit expiries and low sensor batteries across holdings',
  queue: 'default',
  tries: 2,
  backoff: 30,
  middleware: [timeLimit(30)],

  async handle() {
    // One read for every holding's sensors and permit, instead of a full
    // console overview (incidents, passes, zone) per holding.
    let postures: Map<number, SecurityPosture>
    let owned: Set<number>
    try {
      postures = await securityPostures()
      owned = new Set((await liveHoldings()).filter(holding => holding.userId !== null).map(holding => holding.id))
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[security-expiry] failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('CheckSecurityExpiries', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      throw error
    }

    let totalWarnings = 0
    let criticalCount = 0
    let emails = 0
    let failed = 0
    // A grant that ran out ends what its holder set up, as revoking it does.
    for (const farmId of owned) {
      try {
        const paused = await pauseWebhooksOfFormerMembers(farmId)
        if (paused > 0)
          log.warn(`[security-expiry] farm ${farmId}: ${paused} webhook(s) paused, whoever set them up may no longer manage webhooks`)
        emails += tellOwnerOnce(farmId, 'api_keys', apiKeyNotices(listFarmApiKeys(farmId), new Date())) ? 1 : 0
      }
      catch (error) {
        failed++
        log.error(`[security-expiry] the webhooks and API keys of farm ${farmId} could not be checked: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    for (const [farmId, posture] of postures) {
      const warnings = auditSecurityExpiries(posture)
      totalWarnings += warnings.length
      criticalCount += warnings.filter(w => w.severity === 'critical').length
      for (const w of warnings)
        log.warn(`[security-expiry] farm ${farmId} (${w.severity}): ${w.message}`)
      if (!owned.has(farmId))
        continue
      try {
        emails += tellOwnerOnce(farmId, 'expiries', expiryNotices(warnings, posture.permit.soraExpiresAt)) ? 1 : 0
      }
      catch (error) {
        failed++
        log.error(`[security-expiry] the owner of farm ${farmId} could not be told: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    recordScheduledJobHeartbeat('CheckSecurityExpiries', failed > 0 ? 'failed' : 'ok', `${totalWarnings} warning(s) across ${postures.size} holding(s), ${emails} email(s) queued, ${failed} failed`)
    return { totalWarnings, criticalCount, holdingsAudited: postures.size, emails }
  },
})
