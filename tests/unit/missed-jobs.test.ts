import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import digestJob from '../../app/Jobs/SendWeeklyHoldingDigest'
import { recordScheduledJobHeartbeat, SCHEDULED_JOB_CADENCE_MS } from '../../app/Support/notifications/dispatcher'
import { missedJobs, PLANNED_TIMES, RETRIES_OVER_MS } from '../../app/Support/notifications/missed-jobs'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'

describe('jobs missed while the scheduler was down', () => {
  beforeEach(() => configureOperationalStorePath(':memory:'))
  afterEach(() => configureOperationalStorePath(null))

  const ranAt = (job: string, iso: string) => recordScheduledJobHeartbeat(job, 'ok', undefined, new Date(iso))

  it('finds the ones whose last start passed without a run', () => {
    // 05:30 in Berlin is 04:30 UTC in winter and 03:30 UTC in summer.
    ranAt('ScheduleCapabilityFlights', '2026-01-14T04:30:05Z')
    expect(missedJobs(new Date('2026-01-15T04:29:00Z'))).toEqual([])
    expect(missedJobs(new Date('2026-01-15T04:31:00Z'))).toEqual(['ScheduleCapabilityFlights'])
    ranAt('ScheduleCapabilityFlights', '2026-01-15T04:31:30Z')
    expect(missedJobs(new Date('2026-01-15T23:00:00Z'))).toEqual([])

    ranAt('ScheduleCapabilityFlights', '2026-07-14T03:30:05Z')
    expect(missedJobs(new Date('2026-07-15T03:31:00Z'))).toEqual(['ScheduleCapabilityFlights'])
  })

  it('counts from Monday for the weekly digest', () => {
    // Monday 12 January 2026.
    ranAt('SendWeeklyHoldingDigest', '2026-01-12T05:30:05Z')
    expect(missedJobs(new Date('2026-01-18T22:00:00Z'))).toEqual([])
    expect(missedJobs(new Date('2026-01-19T05:29:00Z'))).toEqual([])
    expect(missedJobs(new Date('2026-01-19T05:31:00Z'))).toEqual(['SendWeeklyHoldingDigest'])
  })

  it('finds a weekly digest that failed and that no retry will run again', () => {
    // Monday 21 December 2026.
    const failedAt = (iso: string) => recordScheduledJobHeartbeat('SendWeeklyHoldingDigest', 'failed', undefined, new Date(iso))
    failedAt('2026-12-21T05:30:03Z')
    // The queue waits up to a day between two tries, and is still at it.
    expect(missedJobs(new Date('2026-12-22T05:31:00Z'))).toEqual([])
    expect(missedJobs(new Date('2026-12-24T08:00:00Z'))).toEqual(['SendWeeklyHoldingDigest'])
    // Every try reports, so a run queued for it is not queued a second time.
    failedAt('2026-12-24T08:00:30Z')
    expect(missedJobs(new Date('2026-12-24T12:00:00Z'))).toEqual([])
    ranAt('SendWeeklyHoldingDigest', '2026-12-24T12:05:00Z')
    expect(missedJobs(new Date('2026-12-26T12:00:00Z'))).toEqual([])
  })

  it('waits longer than any job does between two tries', () => {
    expect(RETRIES_OVER_MS).toBeGreaterThan(Math.max(...[digestJob.backoff ?? 0].flat()) * 1000)
  })

  it('leaves a job that has never run to its own time', () => {
    expect(missedJobs(new Date('2026-01-15T12:00:00Z'))).toEqual([])
  })

  it('only names jobs whose runs are watched', () => {
    for (const name of Object.keys(PLANNED_TIMES))
      expect(SCHEDULED_JOB_CADENCE_MS).toHaveProperty(name)
  })
})
