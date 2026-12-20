/** The parts of a herd_moves row the due check reads. */
export interface FinishedMoveRow {
  completed_at?: unknown
  rest_after_minutes?: unknown
}

const DEFAULT_CADENCE_DAYS = 14
const DEFAULT_REST_MINUTES = 120
/** Nightly cron jitter must not slip a move by a day. */
const DUE_TOLERANCE_MS = 3_600_000

/**
 * Has this mob been on its block long enough to move, and rested after any abort?
 *
 * Measured from the last move that actually completed, not from the last one
 * proposed: a proposal a farmer declined should not count as having moved
 * them, and a mob whose move was aborted must rest for `rest_after_minutes`
 * before another proposal is raised.
 *
 * @param recentFinished the herd's most recent move that finished, completed or aborted
 * @param completed the herd's most recent completed move
 * @param capability the farm's herding capability row, for its cadence
 * @param now the instant to judge against, in epoch milliseconds
 */
export function isMoveDue(
  recentFinished: FinishedMoveRow | null | undefined,
  completed: FinishedMoveRow | null | undefined,
  capability: { cadence_days?: unknown },
  now: number,
): boolean {
  const days = Number(capability.cadence_days ?? DEFAULT_CADENCE_DAYS)
  const cadence = Number.isFinite(days) && days > 0 ? days : DEFAULT_CADENCE_DAYS

  if (recentFinished?.completed_at) {
    const finishedAt = new Date(String(recentFinished.completed_at)).getTime()
    const restMinutes = Number(recentFinished.rest_after_minutes ?? DEFAULT_REST_MINUTES)
    const restMs = (Number.isFinite(restMinutes) && restMinutes > 0 ? restMinutes : DEFAULT_REST_MINUTES) * 60_000
    if (Number.isFinite(finishedAt) && finishedAt + restMs > now)
      return false
  }

  if (!completed?.completed_at)
    return true

  const last = new Date(String(completed.completed_at))
  if (Number.isNaN(last.getTime()))
    return true

  const due = new Date(last)
  due.setUTCDate(due.getUTCDate() + cadence)
  return due.getTime() - DUE_TOLERANCE_MS <= now
}
