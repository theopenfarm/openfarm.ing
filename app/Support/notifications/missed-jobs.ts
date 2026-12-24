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
  ScheduleCapabilityFlights: '05:30',
  PlanHerdMoves: '06:00',
  SendWeeklyHoldingDigest: '06:30',
  RunWave9ComplianceWatchdog: '06:45',
  CheckSecurityExpiries: '07:00',
} as const
export type PlannedJob = keyof typeof PLANNED_TIMES

/** Jobs that run on one day of the week only (0 is Sunday). */
const WEEKDAY: Partial<Record<PlannedJob, number>> = { SendWeeklyHoldingDigest: 1 }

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
 * The jobs whose last start passed without a run, because the scheduler was
 * down. A job that has never run is left to its own time: a new server has
 * nothing to make up for.
 */
export function missedJobs(now = new Date()): PlannedJob[] {
  const ran = new Map(getScheduledJobHeartbeats().map(beat => [beat.jobName, Date.parse(beat.lastRunAt)]))
  return (Object.keys(PLANNED_TIMES) as PlannedJob[]).filter((name) => {
    const last = ran.get(name)
    return last !== undefined && last < lastPlanned(name, now)
  })
}

/** Put every missed job on the queue. Called when the scheduler starts. */
export async function queueMissedJobs(now = new Date()): Promise<PlannedJob[]> {
  const missed = missedJobs(now)
  for (const name of missed) {
    await job(name).dispatch()
    log.warn(`[scheduler] ${name} missed its last run and was queued now`)
  }
  return missed
}
