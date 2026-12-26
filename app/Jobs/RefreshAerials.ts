import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { refreshAerials } from '../Support/aerial/photos'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'

/** Fetch the aerial photos holdings are missing, such as after an outline was imported or changed. */
export default new Job({
  name: 'RefreshAerials',
  description: 'Fetch missing aerial photos of the ground holdings lie on',
  queue: 'default',
  tries: 1,
  rate: Every.TenMinutes,
  middleware: [timeLimit(9)],

  async handle() {
    try {
      const run = await refreshAerials()
      if (run.fetched + run.failed + run.dropped > 0)
        log.info(`[aerial] ${run.fetched} photo(s) fetched, ${run.missing} place(s) without one, ${run.failed} failed, ${run.dropped} dropped`)
      recordScheduledJobHeartbeat('RefreshAerials', 'ok', `${run.fetched} fetched, ${run.failed} failed`)
    }
    catch (error) {
      recordScheduledJobFailure('RefreshAerials', 'aerial', error)
      throw error
    }
  },
})
