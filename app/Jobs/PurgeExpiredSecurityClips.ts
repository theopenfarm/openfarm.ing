import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { purgeExpiredIncidents } from '../Support/security/incidents'

/**
 * GDPR Art. 6(1)(f) / BDSG §4 automatic retention purger.
 *
 * Purges expired security incident trigger payloads and records tamper-evident
 * deletion receipts while strictly preserving any incident locked under Legal Hold.
 */
export default new Job({
  name: 'PurgeExpiredSecurityClips',
  description: 'Purge retention-expired farm security incident data not under legal hold',
  queue: 'default',
  tries: 3,
  backoff: 30,
  rate: Every.Hour,

  async handle() {
    try {
      const result = await purgeExpiredIncidents()
      if (result.purged > 0)
        log.info(`[security:gdpr] purged ${result.purged} expired incident(s) (${result.skippedLegalHold} preserved under legal hold)`)
      recordScheduledJobHeartbeat('PurgeExpiredSecurityClips', 'ok', `${result.purged} purged, ${result.skippedLegalHold} held`)
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[security:gdpr] PurgeExpiredSecurityClips failed: ${msg}`)
      try {
        recordScheduledJobHeartbeat('PurgeExpiredSecurityClips', 'failed', msg.slice(0, 200))
      }
      catch {}
      throw error
    }
  },
})
