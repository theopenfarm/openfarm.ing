import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { evaluatePlatformSlo, flushSloObservations, recordSloObservation } from '../../app/Support/security/slo-quota'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'

const count = (ok: number, failed: number) => {
  for (let i = 0; i < ok; i++) recordSloObservation(true)
  for (let i = 0; i < failed; i++) recordSloObservation(false)
}

describe('platform error budget', () => {
  beforeEach(() => configureOperationalStorePath(':memory:'))
  afterEach(() => configureOperationalStorePath(null))

  it('claims nothing before a request has been counted', () => {
    const slo = evaluatePlatformSlo()
    expect(slo.totalRequests).toBe(0)
    expect(slo.alertState).toBe('no_data')
  })

  it('counts answers over the last 28 days and forgets older ones', () => {
    const now = new Date()
    const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000)
    count(0, 50)
    flushSloObservations(daysAgo(28))
    count(990, 5)
    flushSloObservations(daysAgo(27))
    count(5, 0)
    flushSloObservations(now)

    const slo = evaluatePlatformSlo(undefined, now)
    expect(slo.totalRequests).toBe(1000)
    expect(slo.errorRequests).toBe(5)
    expect(slo.observedAvailabilityPct).toBe(99.5)
    expect(slo.alertState).toBe('exhausted')
  })

  it('adds to the day\'s counters, and writes nothing twice', () => {
    count(10, 0)
    flushSloObservations()
    flushSloObservations()
    count(10, 0)
    flushSloObservations()
    expect(evaluatePlatformSlo().totalRequests).toBe(20)
    expect(evaluatePlatformSlo().alertState).toBe('healthy')
  })
})
