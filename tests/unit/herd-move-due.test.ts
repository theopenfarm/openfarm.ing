import { describe, expect, it } from 'bun:test'
import { isMoveDue } from '../../app/Support/herding/move-due'

const at = (iso: string) => Date.parse(iso)
const cadence = { cadence_days: 7 }

describe('when a herd move is due', () => {
  it('is due straight away for a mob that has never completed a move', () => {
    expect(isMoveDue(undefined, undefined, cadence, at('2026-06-01T03:00:00Z'))).toBe(true)
  })

  it('waits out the cadence after the last completed move, with an hour of cron jitter', () => {
    const done = { completed_at: '2026-06-01T03:00:00Z', rest_after_minutes: 60 }
    expect(isMoveDue(done, done, cadence, at('2026-06-08T01:59:00Z'))).toBe(false)
    expect(isMoveDue(done, done, cadence, at('2026-06-08T02:00:00Z'))).toBe(true)
  })

  it('rests a mob after an aborted move even when the cadence has passed', () => {
    const completed = { completed_at: '2026-05-01T03:00:00Z' }
    const aborted = { completed_at: '2026-06-01T03:00:00Z', rest_after_minutes: 90 }
    expect(isMoveDue(aborted, completed, cadence, at('2026-06-01T04:29:00Z'))).toBe(false)
    expect(isMoveDue(aborted, completed, cadence, at('2026-06-01T04:30:00Z'))).toBe(true)
  })

  it('falls back to a 14 day cadence and 120 minute rest for missing or nonsense settings', () => {
    const done = { completed_at: '2026-06-01T03:00:00Z', rest_after_minutes: -5 }
    expect(isMoveDue(done, done, { cadence_days: 'often' }, at('2026-06-15T01:59:00Z'))).toBe(false)
    expect(isMoveDue(done, done, {}, at('2026-06-15T02:00:00Z'))).toBe(true)
    expect(isMoveDue(done, undefined, {}, at('2026-06-01T04:59:00Z'))).toBe(false)
    expect(isMoveDue(done, undefined, {}, at('2026-06-01T05:00:00Z'))).toBe(true)
  })

  it('treats an unreadable completion time as never moved', () => {
    expect(isMoveDue(undefined, { completed_at: 'yesterday-ish' }, cadence, at('2026-06-01T00:00:00Z'))).toBe(true)
  })
})
