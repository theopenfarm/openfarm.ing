import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { recordScheduledJobHeartbeat, SCHEDULED_JOB_CADENCE_MS } from '../../app/Support/notifications/dispatcher'
import { missedJobs, PLANNED_TIMES } from '../../app/Support/notifications/missed-jobs'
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

  it('leaves a job that has never run to its own time', () => {
    expect(missedJobs(new Date('2026-01-15T12:00:00Z'))).toEqual([])
  })

  it('only names jobs whose runs are watched', () => {
    for (const name of Object.keys(PLANNED_TIMES))
      expect(SCHEDULED_JOB_CADENCE_MS).toHaveProperty(name)
  })
})
