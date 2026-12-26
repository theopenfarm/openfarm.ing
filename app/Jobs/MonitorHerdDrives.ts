import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { fanOutSecurityEvent } from '../Support/security/fanout'

/** Minutes past its own limit before a drive counts as silent: time to land and report. */
const REPORT_MARGIN_MINUTES = 10

/** What a move without a stored limit is held to, as its evidence is. */
const DEFAULT_MAX_DRIVE_MINUTES = 20

/**
 * Overdue drive watchdog.
 *
 * A drive ends when the aircraft or its pilot reports it finished or stopped.
 * If neither does, the move stays `flying` and the mob belongs to no block,
 * with nobody told. Every five minutes this raises `herd_move.overdue` for
 * each drive past its limit; the fan-out alerts, and shows it on the live
 * feed, once per move, however often the event is repeated.
 *
 * It only tells. Where the animals are is something a person has to go and
 * see, so the move stays as it is until somebody reports it.
 */
export default new Job({
  name: 'MonitorHerdDrives',
  description: 'Alert the holding to a drone drive that has stopped reporting',
  queue: 'default',
  tries: 2,
  backoff: 30,
  middleware: [timeLimit(4)],

  async handle() {
    const now = Date.now()
    let moves: { id: number, farm_id: number, herd_id: number, started_at: string | null, max_drive_minutes: number | null }[]
    try {
      moves = await db.selectFrom('herd_moves')
        .select(['id', 'farm_id', 'herd_id', 'started_at', 'max_drive_minutes'])
        .where('status', '=', 'flying')
        .execute() as typeof moves
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      recordScheduledJobHeartbeat('MonitorHerdDrives', 'failed', `load_moves_error: ${message.slice(0, 120)}`)
      throw error
    }

    let overdue = 0
    let failed = 0
    for (const move of moves) {
      const limit = Number(move.max_drive_minutes) > 0 ? Number(move.max_drive_minutes) : DEFAULT_MAX_DRIVE_MINUTES
      const due = Date.parse(String(move.started_at ?? '')) + (limit + REPORT_MARGIN_MINUTES) * 60_000
      // A start nobody can read is not proof the drive is on time.
      if (due >= now)
        continue

      overdue += 1
      try {
        await fanOutSecurityEvent('herd_move.overdue', {
          farm_id: Number(move.farm_id),
          moveId: Number(move.id),
          herdId: Number(move.herd_id),
          startedAt: move.started_at,
        })
      }
      catch (error) {
        failed += 1
        log.warn(`[herd-drives] alert for move ${move.id} on farm ${move.farm_id} failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    recordScheduledJobHeartbeat('MonitorHerdDrives', failed > 0 ? 'failed' : 'ok', `flying=${moves.length}, overdue=${overdue}, failed=${failed}`)
    return { flying: moves.length, overdue, failed }
  },
})
