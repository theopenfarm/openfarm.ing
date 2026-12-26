import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { warnOfFrostTonight } from '../Support/agronomy/frost-warning'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'

/**
 * Tells owners in the afternoon that tonight may freeze.
 *
 * It runs every hour and looks only in the afternoon, so a forecast service
 * that is down at two is asked again at three. The outbox takes one email per
 * holding and night.
 */
export default new Job({
  name: 'WarnFrostNights',
  description: 'Email owners with frost protection when the coming night may freeze',
  queue: 'default',
  tries: 2,
  backoff: 60,
  middleware: [timeLimit(25)],

  async handle() {
    try {
      const run = await warnOfFrostTonight()
      const blind = run.fields > 0 && run.unavailable === run.fields
      if (run.unavailable > 0)
        log.warn(`[frost] no forecast for ${run.unavailable} of ${run.fields} field(s)`)
      recordScheduledJobHeartbeat('WarnFrostNights', blind ? 'failed' : 'ok', run.looked ? `${run.fields} field(s), ${run.unavailable} without a forecast, ${run.emails} email(s) queued` : 'nothing to look at now')
      return run
    }
    catch (error) {
      recordScheduledJobHeartbeat('WarnFrostNights', 'failed', (error instanceof Error ? error.message : String(error)).slice(0, 160))
      throw error
    }
  },
})
