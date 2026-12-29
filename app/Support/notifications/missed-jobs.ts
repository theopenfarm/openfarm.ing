import { log } from '@stacksjs/logging'
import { job } from '@stacksjs/queue'
import { isoToWallDay, wallTimeToIso } from '../local-time'
import { getScheduledJobHeartbeats } from './dispatcher'

const ZONE = 'Europe/Berlin'
const DAY_MS = 86_400_000

/** When the jobs that run once a day, or once a week, start (Berlin time). app/Scheduler.ts reads them from here. */
export const PLANNED_TIMES = {
  RunRetentionSweep: '03:30',
  PurgeDetachedHoldings: '03:40',
  PurgeUnconfirmedSignups: '03:45',
  ReconcileTreeSubscriptions: '03:55',
  AuthPrune: '04:05',
  ScheduleCapabilityFlights: '05:30',
  PlanHerdMoves: '06:00',
  SendWeeklyHoldingDigest: '06:30',
  RunWave9ComplianceWatchdog: '06:45',
  CheckSecurityExpiries: '07:00',
} as const
export type PlannedJob = keyof typeof PLANNED_TIMES

/** Jobs that run on one day of the week only (0 is Sunday). */
const WEEKDAY: Partial<Record<PlannedJob, number>> = { SendWeeklyHoldingDigest: 1 }

/**
 * How long after a failed run the queue is known to have given up on it. The
 * longest wait between two tries is a day, and every try reports.
 */
export const RETRIES_OVER_MS = 25 * 3_600_000

/** The last time this job should have started, up to now. */
function lastPlanned(name: PlannedJob, now: Date): number {
  const [hour, minute] = PLANNED_TIMES[name].split(':').map(Number) as [number, number]
  for (let back = 0; back <= 7; back++) {
    const day = isoToWallDay(new Date(now.getTime() - back * DAY_MS).toISOString(), ZONE)
    const weekday = WEEKDAY[name]
    if (weekday !== undefined && new Date(`${day}T00:00:00Z`).getUTCDay() !== weekday)
      continue
    const at = Date.parse(wallTimeToIso(day, { hour, minute, second: 0 }, ZONE) ?? '')
    if (at <= now.getTime())
      return at
  }
  return Number.NaN
}

/**
 * The jobs to make up for: those whose last start passed without a run,
 * because the scheduler was down, and those whose last run failed with no try
 * left. The second is in effect the weekly digest, which would otherwise stay
 * failed until the next Monday; a daily job has run again by then. A job that
 * has never run is left to its own time: a new server has nothing to make up
 * for.
 */
export function missedJobs(now = new Date()): PlannedJob[] {
  const beats = new Map(getScheduledJobHeartbeats().map(beat => [beat.jobName, beat]))
  return (Object.keys(PLANNED_TIMES) as PlannedJob[]).filter((name) => {
    const beat = beats.get(name)
    if (!beat)
      return false
    const last = Date.parse(beat.lastRunAt)
    return last < lastPlanned(name, now) || (beat.status === 'failed' && now.getTime() - last > RETRIES_OVER_MS)
  })
}

/** Put every missed job on the queue. Called when the scheduler starts. */
export async function queueMissedJobs(now = new Date()): Promise<PlannedJob[]> {
  const missed = missedJobs(now)
  for (const name of missed) {
    await job(name).dispatch()
    log.warn(`[scheduler] ${name} missed its last run, or failed it, and was queued now`)
  }
  return missed
}
