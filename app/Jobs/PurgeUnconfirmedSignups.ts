import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { timeLimit } from '../Support/job-time-limit'
import { purgeUnconfirmedSignups } from '../Support/newsletter'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'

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
  middleware: [timeLimit(30)],

  async handle() {
    try {
      const purged = await purgeUnconfirmedSignups()
      if (purged > 0)
        log.info(`[newsletter] deleted ${purged} unconfirmed signup(s)`)
      recordScheduledJobHeartbeat('PurgeUnconfirmedSignups', 'ok', `${purged} deleted`)
    }
    catch (error) {
      recordScheduledJobFailure('PurgeUnconfirmedSignups', 'newsletter', error)
      throw error
    }
  },
})
