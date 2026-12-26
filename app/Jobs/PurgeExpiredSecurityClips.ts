import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'
import { purgeEndedPresences, purgeExpiredIncidents } from '../Support/security/incidents'

/**
 * GDPR Art. 6(1)(f) / BDSG §4 automatic retention purger.
 *
 * Purges expired security incident trigger payloads and records tamper-evident
 * deletion receipts while strictly preserving any incident locked under Legal Hold,
 * and deletes gate passes 30 days after they ended.
 */
export default new Job({
  name: 'PurgeExpiredSecurityClips',
  description: 'Purge retention-expired farm security incident data not under legal hold',
  queue: 'default',
  tries: 3,
  backoff: 30,
  rate: Every.Hour,
  middleware: [timeLimit(25)],

  async handle() {
    try {
      const result = await purgeExpiredIncidents()
      const passes = await purgeEndedPresences()
      if (result.purged > 0 || passes > 0)
        log.info(`[security:gdpr] purged ${result.purged} expired incident(s) (${result.skippedLegalHold} preserved under legal hold) and ${passes} ended pass(es)`)
      recordScheduledJobHeartbeat('PurgeExpiredSecurityClips', 'ok', `${result.purged} purged, ${result.skippedLegalHold} held, ${passes} passes`)
    }
    catch (error) {
      recordScheduledJobFailure('PurgeExpiredSecurityClips', 'security:gdpr', error)
      throw error
    }
  },
})
