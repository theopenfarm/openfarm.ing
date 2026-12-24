import { dispatch } from '@stacksjs/events'
import { log } from '@stacksjs/logging'

/**
 * Do work the answer does not wait for, such as sending what an action set off.
 *
 * It starts on a later turn of the event loop. Started right away it would run
 * in between the steps of whatever else is going on, and a write of its own
 * could then wait for the lock of a transaction that cannot finish while it
 * waits. A failure is logged, never swallowed: nobody else hears of it.
 */
export function inBackground(label: string, work: () => unknown): void {
  setImmediate(async () => {
    try {
      await work()
    }
    catch (error) {
      log.error(`[background] ${label} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

/**
 * Tell an event's listeners without making the caller wait for them, or fail
 * with them. What they could not do is logged. Inside `runWithIdempotency` the
 * event is held until the operation has committed.
 */
export function announce(...event: Parameters<typeof dispatch>): void {
  void Promise.resolve(dispatch(...event)).catch((error) => {
    log.error(`[events] a listener of ${String(event[0])} failed: ${error instanceof Error ? error.message : String(error)}`)
  })
}
