import type { FarmEmail } from '../Support/farms/notifications'
import { Job } from '@stacksjs/queue'
import { deliverFarmEmail } from '../Mail/FarmEmails'

/**
 * The emails around a farm's public page: the code that proves a claim, how a
 * claim was decided, what came of a report, a question to the farm and its
 * answer. The code is made here, when it is sent, so it is never in the queue.
 */
export default new Job({
  name: 'SendFarmEmail',
  description: 'Email a claim code, a question to a farm or its answer, or how a claim or a report was decided',
  queue: 'emails',
  tries: 3,
  backoff: 60,
  timeout: 30,

  async handle(payload: FarmEmail) {
    await deliverFarmEmail(payload)
  },
})
