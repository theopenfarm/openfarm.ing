import { join } from 'node:path'
import process from 'node:process'
import { log } from '@stacksjs/logging'
import { alertOnFailure } from '@stacksjs/notifications'
import { schedule } from '@stacksjs/scheduler'
import { PLANNED_TIMES, queueMissedJobs } from './Support/notifications/missed-jobs'
import { bootOpenFarmRuntime } from './Support/runtime-boot'

/**
 * **Scheduler**
 *
 * Define scheduled jobs for daily capability planning and herding proposals.
 * Signal shutdown is owned by `@stacksjs/scheduler`'s built-in `stopOnSignals()`
 * so there are no competing `SIGINT`/`SIGTERM` listeners.
 *
 * Every job names how long its lock may stand. This process never starts a job
 * that is still running, so each job also gives up by itself, inside its lock
 * (app/Support/job-time-limit.ts). The lock is what a second process sees, and one left by a process that died holds the job back until
 * it expires. The default is a whole day, which would have silenced a
 * five-minute watchdog until tomorrow. Each value is well past the job's
 * longest run and short enough that a crash costs at most the next run or two.
 *
 * Nothing runs between 02:00 and 03:00: that hour does not exist on the night
 * the clocks go forward and comes round twice on the night they go back.
 *
 * The daily planning, clean-up and notice jobs run on the queue, whose worker
 * tries them again after a failure: a job run here runs once. Each of them
 * looks for what is due, so a second run repeats nothing. One that was missed
 * because this process was down at its time is made up for when it starts.
 */
export default function () {
  void bootOpenFarmRuntime()
    .then(() => process.env.APP_ENV === 'production' ? queueMissedJobs() : undefined)
    .catch((error) => {
      log.error(`[scheduler] missed jobs could not be made up for: ${error instanceof Error ? error.message : String(error)}`)
    })

  schedule
    .job('ScheduleCapabilityFlights')
    .daily()
    .at(PLANNED_TIMES.ScheduleCapabilityFlights)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  schedule
    .job('PlanHerdMoves')
    .daily()
    .at(PLANNED_TIMES.PlanHerdMoves)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  schedule
    .job('PurgeExpiredSecurityClips')
    .hourly()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(30)

  schedule
    .job('WarnFrostNights')
    .hourly()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(30)

  schedule
    .job('WatchDrones')
    .hourly()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(30)

  schedule
    .job('MonitorSecurityHeartbeats')
    .everyFiveMinutes()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(10)

  schedule
    .job('MonitorLoneWorkerCheckIns')
    .everyFiveMinutes()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(10)

  schedule
    .job('MonitorHerdDrives')
    .everyFiveMinutes()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(10)

  // Runs behind a slow receiver finish well inside five minutes; the outbox
  // leases each delivery, so even an overlap sends nothing twice.
  schedule
    .job('DeliverAlerts')
    .everyMinute()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(5)

  schedule
    .job('RunSecurityReadinessDrill')
    .weekly()
    .at('03:00')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(60)

  schedule
    .job('CheckSecurityExpiries')
    .daily()
    .at(PLANNED_TIMES.CheckSecurityExpiries)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  schedule
    .job('AuditIntegrityAndEnergy')
    .daily()
    .at('01:30')
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(60)

  schedule
    .job('SendWeeklyHoldingDigest')
    // Monday morning: weekly() runs on Sunday.
    .onDays([1])
    .at(PLANNED_TIMES.SendWeeklyHoldingDigest)
    .setTimeZone('Europe/Berlin')
    .onQueue('emails')
    .withoutOverlapping(60)

  schedule
    .job('RunWave9ComplianceWatchdog')
    .daily()
    .at(PLANNED_TIMES.RunWave9ComplianceWatchdog)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  schedule
    .job('RunRetentionSweep')
    .daily()
    .at(PLANNED_TIMES.RunRetentionSweep)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  schedule
    .job('PurgeDetachedHoldings')
    .daily()
    .at(PLANNED_TIMES.PurgeDetachedHoldings)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  schedule
    .job('PurgeUnconfirmedSignups')
    .daily()
    .at(PLANNED_TIMES.PurgeUnconfirmedSignups)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  schedule
    .job('ReconcileTreeSubscriptions')
    .daily()
    .at(PLANNED_TIMES.ReconcileTreeSubscriptions)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  // In place of the framework's `auth/prune`, which this name turns off.
  schedule
    .job('AuthPrune')
    .daily()
    .at(PLANNED_TIMES.AuthPrune)
    .setTimeZone('Europe/Berlin')
    .onQueue('default')
    .withoutOverlapping(60)

  // An outline somebody imports gets its aerial photo within ten minutes.
  schedule
    .job('RefreshAerials')
    .everyTenMinutes()
    .setTimeZone('Europe/Berlin')
    .withoutOverlapping(10)

  // The framework would back up at 02:30, which one night a year does not
  // exist. After the purges above, so a dump holds nothing they deleted.
  // Offsite the nightly dumps have a folder of their own: each deploy copies a
  // dump too, and in one folder a day of deploys would push the nights out.
  // `timeout` stops a dump or a restore that hangs, with everything it started.
  const buddy = `/usr/bin/timeout --kill-after=30s 55m ${join(process.cwd(), 'buddy')}`
  const offsite = process.env.DB_BACKUP_DESTINATION?.trim().replace(/\/+$/, '')
  schedule
    .command(`${buddy} db:backup${offsite ? ` --destination ${offsite}/nightly` : ''}`)
    .daily()
    .at('04:15')
    .setTimeZone('Europe/Berlin')
    .environments('production')
    .withoutOverlapping(60)
    .onFailure(alertOnFailure('Database backup', { source: 'backup' }))

  // Left to itself the framework restores the newest dump once a month. A dump
  // is only known to be good once it has restored, and this database restores
  // in seconds, so every night's dump is tried: the offsite copy where there is
  // one, since that is the copy left when the server is lost.
  schedule
    .command(`${buddy} db:restore-test${offsite ? ` --from ${offsite}/nightly/latest` : ''}`)
    .daily()
    .at('05:00')
    .setTimeZone('Europe/Berlin')
    .environments('production')
    .withoutOverlapping(60)
    .onFailure(alertOnFailure('Database restore test', { source: 'backup' }))
}
