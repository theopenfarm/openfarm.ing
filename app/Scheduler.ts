import process from 'node:process'
import { log } from '@stacksjs/logging'
import { schedule } from '@stacksjs/scheduler'

let shutdownHooksRegistered = false

function shutdown(): void {
  schedule
    .gracefulShutdown()
    .then(() => process.exit(0))
    .catch((error) => {
      log.error(`[scheduler] graceful shutdown failed: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(1)
    })
}

/**
 * **Scheduler**
 *
 * Define scheduled jobs for daily capability planning and herding proposals.
 * Signal handlers are registered lazily inside bootstrap (once per process) so
 * importing this module in tests or tooling never leaks global listeners.
 */
export default function () {
  schedule
    .job('ScheduleCapabilityFlights')
    .daily()
    .at('05:30')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('PlanHerdMoves')
    .daily()
    .at('06:00')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  if (!shutdownHooksRegistered) {
    shutdownHooksRegistered = true
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  }
}
