import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { purgeUnconfirmedSignups } from '../Support/newsletter'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'

/**
 * Delete waitlist signups that were never confirmed once their confirmation
 * link has expired. An unconfirmed address was given by somebody who may not
 * own it, so it is kept only as long as the link it was sent can be used
 * (GDPR Art. 5(1)(c) and (e)).
 */
export default new Job({
  name: 'PurgeUnconfirmedSignups',
  description: 'Delete waitlist signups never confirmed within the confirmation window',
  queue: 'default',
  tries: 3,
  backoff: 60,
  rate: Every.Day,

  async handle() {
    try {
      const purged = await purgeUnconfirmedSignups()
      if (purged > 0)
        log.info(`[newsletter] deleted ${purged} unconfirmed signup(s)`)
      recordScheduledJobHeartbeat('PurgeUnconfirmedSignups', 'ok', `${purged} deleted`)
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[newsletter] PurgeUnconfirmedSignups failed: ${msg}`)
      try {
        recordScheduledJobHeartbeat('PurgeUnconfirmedSignups', 'failed', msg.slice(0, 200))
      }
      catch {}
      throw error
    }
  },
})
