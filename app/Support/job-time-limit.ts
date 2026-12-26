import type { JobMiddleware, JobMiddlewareContext } from '@stacksjs/queue'
import { log } from '@stacksjs/logging'
import { getScheduledJobHeartbeats, recordScheduledJobHeartbeat } from './notifications/dispatcher'

/**
 * Gives up on a scheduled job after `minutes`, so that a run that hangs costs
 * the job that run and not every later one: neither the scheduler nor the
 * queue starts a job again while one is still open.
 *
 * The framework reads a job's own `timeout` only when the queue worker runs it,
 * never when the scheduler does. A middleware runs around the job in both, so
 * every job in app/Scheduler.ts carries this one, with a limit inside its lock.
 *
 * What hangs cannot be stopped from outside and may still finish late, as with
 * the framework's timeout. Each of these jobs looks for what is due, so a
 * second run beside it repeats nothing. A job that never yields blocks the
 * timer as well; the whole scheduler is then silent, which /api/health/jobs
 * reports.
 */
export function timeLimit(minutes: number): JobMiddleware & { minutes: number } {
  const middleware = async (job: JobMiddlewareContext, next: () => Promise<void> | void): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const problem = `did not finish within ${minutes} minutes`
        reportUnfinished(job.jobName, problem)
        reject(new Error(`${job.jobName} ${problem}`))
      }, minutes * 60_000)
    })
    try {
      await Promise.race([next(), limit])
    }
    finally {
      clearTimeout(timer)
    }
  }
  return Object.assign(middleware, { minutes })
}

/**
 * Marks the job failed at once, but leaves the time of its last finished run.
 * A job that hangs every time then counts as overdue after two runs, and
 * /api/health/jobs answers 503, as if it had not been started at all.
 */
function reportUnfinished(jobName: string, problem: string): void {
  try {
    const last = Date.parse(getScheduledJobHeartbeats().find(beat => beat.jobName === jobName)?.lastRunAt ?? '')
    recordScheduledJobHeartbeat(jobName, 'failed', problem, Number.isFinite(last) ? new Date(last) : new Date())
  }
  catch (error) {
    log.error(`[scheduler] ${jobName} heartbeat not recorded: ${error instanceof Error ? error.message : String(error)}`)
  }
}
