import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'
import { reconcileTreeSubscriptions } from '../Support/trees/billing'

/**
 * Daily maintenance and Stripe drift reconciliation for orchard tree
 * adoption subscriptions: frees expired pending checkouts, finalizes ended
 * cancellations, and runs `@stacksjs/payments` subscription reconciliation
 * when Stripe is configured.
 */
export default new Job({
  name: 'ReconcileTreeSubscriptions',
  description: 'Expire stale tree checkouts, finalize ended cancellations, and reconcile Stripe tree subscriptions',
  queue: 'default',
  tries: 3,
  backoff: 60,
  rate: Every.Day,
  middleware: [timeLimit(30)],

  async handle() {
    try {
      const summary = await reconcileTreeSubscriptions()
      if (summary.expiredPending > 0 || summary.finalizedCanceling > 0 || summary.adoptionsSynced > 0) {
        log.info(
          `[trees] reconciled subscriptions: expired=${summary.expiredPending}, finalized=${summary.finalizedCanceling}, stripeChecked=${summary.stripeChecked}, synced=${summary.adoptionsSynced}`,
        )
      }
      recordScheduledJobHeartbeat(
        'ReconcileTreeSubscriptions',
        'ok',
        `${summary.expiredPending} expired, ${summary.finalizedCanceling} finalized, ${summary.adoptionsSynced} synced`,
      )
    }
    catch (error) {
      recordScheduledJobFailure('ReconcileTreeSubscriptions', 'trees', error)
      throw error
    }
  },
})
