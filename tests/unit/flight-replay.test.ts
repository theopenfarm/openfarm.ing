import type { ReplayPoint } from '../../resources/functions/flight-replay'
import { describe, expect, test } from 'bun:test'
import { clockText, frameAt, lastReached, momentAt, samplePosition, stepFrom } from '../../resources/functions/flight-replay'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a drone\'s recording is kept, played to the right people and labelled for what it is', async () => {
  await runPrivateDatabaseFixture('Flight replay', 'tests/fixtures/flight-replay.ts', 'flight-replay')
}, 240_000)

describe('the player', () => {
  const points: ReplayPoint[] = [[0, 0, 100, 0, null, 90], [10, 100, 100, 40, null, 80], [20, 100, 0, 40, 180, 70]]

  test('places the drone between two points, facing where it flies', () => {
    expect(momentAt(points, 5)).toEqual({ x: 50, y: 100, altitudeM: 20, headingDeg: 90, batteryPercent: 90 })
    expect(momentAt(points, 15)).toMatchObject({ x: 100, y: 50, headingDeg: 0 })
    expect(momentAt(points, 20)).toMatchObject({ x: 100, y: 0, headingDeg: 180 })
    expect(momentAt(points, 99)).toMatchObject({ x: 100, y: 0 })
    expect(momentAt([], 5)).toBeNull()
  })

  test('shows the last picture taken, and none before the first', () => {
    const frames = [{ t: 5, x: 0, y: 0, url: 'a' }, { t: 12, x: 0, y: 0, url: 'b' }]
    expect([0, 5, 11, 12, 60].map(t => frameAt(frames, t)?.url ?? null)).toEqual([null, 'a', 'a', 'b', 'b'])
  })

  test('goes from one finding to the next, and knows which one was reached last', () => {
    const moments = [10, 10, 25, 60]
    expect([0, 10, 24, 25, 99].map(t => lastReached(moments, t))).toEqual([null, 10, 10, 25, 60])
    expect([0, 10, 25, 60].map(t => stepFrom(moments, t, 1))).toEqual([10, 25, 60, null])
    expect([10, 25, 60, 99].map(t => stepFrom(moments, t, -1))).toEqual([null, 10, 25, 60])
  })

  test('writes times as a clock and keeps the sample picture in its frame', () => {
    expect([0, 75, 3725].map(clockText)).toEqual(['0:00', '1:15', '1:02:05'])
    expect(samplePosition({ width: 1000, height: 500 }, { x: 250, y: 900 })).toBe('25.00% 100.00%')
  })
})
