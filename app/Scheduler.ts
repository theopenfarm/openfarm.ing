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

  schedule
    .job('PurgeExpiredSecurityClips')
    .hourly()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('MonitorSecurityHeartbeats')
    .everyFiveMinutes()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('MonitorLoneWorkerCheckIns')
    .everyFiveMinutes()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('RunSecurityReadinessDrill')
    .weekly()
    .at('03:00')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('CheckSecurityExpiries')
    .daily()
    .at('07:00')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('AuditIntegrityAndEnergy')
    .daily()
    .at('02:30')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('SendWeeklyHoldingDigest')
    .weekly()
    .at('06:30')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('RunWave9ComplianceWatchdog')
    .daily()
    .at('06:45')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('RunRetentionSweep')
    .daily()
    .at('03:30')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  if (!shutdownHooksRegistered) {
    shutdownHooksRegistered = true
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  }
}
