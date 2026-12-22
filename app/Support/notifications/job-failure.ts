import { log } from '@stacksjs/logging'
import { recordScheduledJobHeartbeat } from './dispatcher'

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

/**
 * Logs why a scheduled job failed and marks its heartbeat failed.
 *
 * The caller rethrows the error itself, so it must survive this: when the
 * store the heartbeat lives in is what broke, that is logged as a second
 * problem and never replaces the first.
 */
export function recordScheduledJobFailure(jobName: string, tag: string, error: unknown): void {
  const message = messageOf(error)
  log.error(`[${tag}] ${jobName} failed: ${message}`)
  try {
    recordScheduledJobHeartbeat(jobName, 'failed', message.slice(0, 200))
  }
  catch (heartbeatError) {
    log.error(`[${tag}] ${jobName} heartbeat not recorded: ${messageOf(heartbeatError)}`)
  }
}
