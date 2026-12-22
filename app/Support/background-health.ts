import { readWorkerSnapshots, resolveQueueDriver } from '@stacksjs/queue'
import { SCHEDULED_JOB_CADENCE_MS, scheduledJobHealth } from './notifications/dispatcher'

/** Three missed runs of the five-minute jobs, or as long as one deploy may take. */
const SCHEDULER_SILENT_MS = 15 * 60_000
const FREQUENT_CADENCE_MS = 5 * 60_000

export interface BackgroundHealth {
  /** `stopped` covers a scheduler that has never run any job. */
  scheduler: 'running' | 'stopped'
  /** `not_needed` when the queue runs jobs in the request that queued them. */
  queueWorker: 'running' | 'stopped' | 'not_needed'
  jobs: { name: string, status: 'ok' | 'failed' | 'overdue' | 'never_run', lastRunAt: string | null }[]
}

/**
 * Whether the two processes behind the website are doing their work. A page
 * can answer for weeks while neither runs, and then no lone-worker alarm, no
 * herding proposal and no queued email goes out.
 */
export async function backgroundHealth(now = new Date()): Promise<BackgroundHealth> {
  const health = scheduledJobHealth(now).filter(job => SCHEDULED_JOB_CADENCE_MS[job.jobName] !== undefined)

  // The jobs due every five minutes are the scheduler's pulse: any one of
  // them reporting, whatever it reports, means the scheduler is alive.
  const scheduler = health.some(job => SCHEDULED_JOB_CADENCE_MS[job.jobName]! <= FREQUENT_CADENCE_MS
    && job.ageSeconds !== null && job.ageSeconds * 1000 <= SCHEDULER_SILENT_MS)
    ? 'running'
    : 'stopped'

  const driver = resolveQueueDriver()
  const queueWorker = driver === 'sync' || driver === 'memory'
    ? 'not_needed'
    : (await readWorkerSnapshots(now.getTime())).some(snapshot => snapshot.worker.status !== 'stopped') ? 'running' : 'stopped'

  return {
    scheduler,
    queueWorker,
    jobs: health.map(job => ({
      name: job.jobName,
      status: job.status === 'never_run' ? 'never_run' : job.stale ? 'overdue' : job.status,
      lastRunAt: job.lastRunAt,
    })),
  }
}
