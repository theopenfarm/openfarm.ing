import { join } from 'node:path'
import process from 'node:process'
import { alertOnFailure } from '@stacksjs/notifications'
import { schedule } from '@stacksjs/scheduler'
import { bootOpenFarmRuntime } from './Support/runtime-boot'

/**
 * **Scheduler**
 *
 * Define scheduled jobs for daily capability planning and herding proposals.
 * Signal shutdown is owned by `@stacksjs/scheduler`'s built-in `stopOnSignals()`
 * so there are no competing `SIGINT`/`SIGTERM` listeners.
 */
export default function () {
  void bootOpenFarmRuntime()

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
    .job('MonitorHerdDrives')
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
    // Monday morning: weekly() runs on Sunday.
    .onDays([1])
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

  schedule
    .job('PurgeDetachedHoldings')
    .daily()
    .at('03:40')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  schedule
    .job('PurgeUnconfirmedSignups')
    .daily()
    .at('03:45')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping()

  // Left to itself the framework restores the newest dump once a month. A dump
  // is only known to be good once it has restored, and this database restores
  // in seconds, so every night's dump is tried. In server time, like the
  // framework's `db:backup` at 02:30 that it checks.
  schedule
    .command(`${join(process.cwd(), 'buddy')} db:restore-test`)
    .daily()
    .at('05:00')
    .environments('production')
    .withoutOverlapping()
    .onFailure(alertOnFailure('Database restore test', { source: 'backup' }))
}
