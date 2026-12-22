import type { Job } from '@stacksjs/queue'
import type { FlightBlackboxRecord } from '../../app/Support/fleet/flight-blackbox'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { db } from '@stacksjs/database'
import RunRetentionSweep, { evaluateRetentionSweep, purgeDiagnostics, sweepUnownedStatutoryRecords } from '../../app/Jobs/RunRetentionSweep'
import { analyzeAndRecordFlightBlackbox, FLEET_BLACKBOX_NS, listFlightBlackboxRecords } from '../../app/Support/fleet/flight-blackbox'
import { VETERINARY_TREATMENTS_NS } from '../../app/Support/herding/veterinary-withdrawal'
import { configureOperationalStorePath, opsKvDelete, opsKvGet, opsKvRows, opsKvSet } from '../../app/Support/sqlite-kv'
import { daysCovering, LIVE_HOLDING_CEILING_DAYS, STATUTORY_RETENTION } from '../../app/Support/statutory-retention'

async function runJob(job: Job): Promise<unknown> {
  const handle = job.handle
  if (typeof handle !== 'function')
    throw new Error(`Job ${job.name ?? 'unknown'} has no inline handler`)
  return await handle.call(job, undefined)
}

const flight = (farmId: number, i: number) => ({
  farmId,
  assetSerial: 'SN-1',
  missionPurpose: 'scouting',
  durationMinutes: 20,
  maxCellVoltageSagV: 0.1,
  maxMotorTempDeltaC: 4,
  rmsVibrationMs2: 10,
  rtkFixLossPercent: 1,
  minBatteryReservePercent: 40,
  flightId: `F-${i}`,
  flownAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
})

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

describe('statutory retention', () => {
  beforeEach(() => configureOperationalStorePath(':memory:'))
  afterEach(() => configureOperationalStorePath(null))

  test('the legal minimum in days covers the period in calendar years, leap days included', () => {
    expect(daysCovering(3)).toBe(1096)
    expect(daysCovering(5)).toBe(1827)
    expect(daysCovering(7)).toBe(2557)
    // The longest stretches the periods can span.
    const span = (from: string, years: number) => (Date.UTC(Number(from.slice(0, 4)) + years, Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10))) - Date.parse(from)) / 86_400_000
    expect(span('2027-03-01', 3)).toBeLessThanOrEqual(daysCovering(3))
    expect(span('2027-03-01', 5)).toBeLessThanOrEqual(daysCovering(5))
    expect(STATUTORY_RETENTION.flightLogs.minDays).toBe(1096)
    expect(STATUTORY_RETENTION.veterinaryTreatments.minDays).toBe(1827)
  })

  test('every flight is logged and kept: no count of flights pushes an earlier one out', () => {
    for (let i = 0; i < 520; i++)
      analyzeAndRecordFlightBlackbox(flight(31, i))
    const logs = listFlightBlackboxRecords(31)
    expect(logs).toHaveLength(520)
    expect(logs[0]!.flightId).toBe('F-519')
    expect(logs.some(log => log.flightId === 'F-0')).toBe(true)
    // One row per flight, keyed by the holding, so erasure and the sweep find them.
    expect(opsKvRows(FLEET_BLACKBOX_NS).every(row => row.key.startsWith('31:'))).toBe(true)
    expect(() => analyzeAndRecordFlightBlackbox(flight(31, 7))).toThrow('already recorded')
  })

  test('a holding\'s log from before the split is read, and split into rows when it next logs', () => {
    const earlier = analyzeAndRecordFlightBlackbox(flight(32, 1))
    const legacy = listFlightBlackboxRecords(32)
    // As the store held it before: one row for the holding, every flight inside.
    for (const row of opsKvRows(FLEET_BLACKBOX_NS))
      opsKvDelete(FLEET_BLACKBOX_NS, row.key)
    opsKvSet(FLEET_BLACKBOX_NS, '32', legacy, null)
    expect(listFlightBlackboxRecords(32).map(r => r.logId)).toEqual([earlier.logId])
    expect(() => analyzeAndRecordFlightBlackbox(flight(32, 1))).toThrow('already recorded')
    const next = analyzeAndRecordFlightBlackbox(flight(32, 2))
    expect(opsKvGet(FLEET_BLACKBOX_NS, '32')).toBeNull()
    expect(listFlightBlackboxRecords(32).map(r => r.logId).sort()).toEqual([earlier.logId, next.logId].sort())
  })

  test('the sweep keeps flight logs and treatment records for their legal period, then up to the ceiling', async () => {
    const entry = (logId: string, ageDays: number): FlightBlackboxRecord => ({ ...flight(33, 0), standard: 'EASA-AMC1-UAS.SPEC.050', logId, recordedAt: daysAgo(ageDays), flownAt: daysAgo(ageDays), groundingRequired: false, complete: true, anomalies: [], logEntrySha256: 'x' })
    opsKvSet(FLEET_BLACKBOX_NS, '33:month', entry('month', 40), null)
    opsKvSet(FLEET_BLACKBOX_NS, '33:old', entry('old', LIVE_HOLDING_CEILING_DAYS + 5), null)
    const treatment = (id: string, ageDays: number) => ({ id, administeredAt: daysAgo(ageDays), milkClearedAt: daysAgo(ageDays - 10), meatClearedAt: daysAgo(ageDays - 30) })
    opsKvSet(VETERINARY_TREATMENTS_NS, '33:7', [treatment('recent', 400), treatment('old', LIVE_HOLDING_CEILING_DAYS + 5)], null)

    await runJob(RunRetentionSweep)

    // A month-old flight log is a legal record now, not 30-day telemetry.
    expect(opsKvGet(FLEET_BLACKBOX_NS, '33:month')).not.toBeNull()
    expect(opsKvGet(FLEET_BLACKBOX_NS, '33:old')).toBeNull()
    expect((opsKvGet<Array<{ id: string }>>(VETERINARY_TREATMENTS_NS, '33:7') ?? []).map(t => t.id)).toEqual(['recent'])
  })

  test('a record inside its legal period is never purged, whatever its category', () => {
    const now = Date.parse('2030-01-01T00:00:00.000Z')
    const at = (days: number) => new Date(now - days * 86_400_000).toISOString()
    const decision = evaluateRetentionSweep([
      { id: 'flight', category: 'flight_log', createdAt: at(1095), legalHold: false },
      { id: 'vet', category: 'veterinary_treatment', createdAt: at(1826), legalHold: false },
      { id: 'spray', category: 'spray_record', createdAt: at(1095), legalHold: false },
    ], now)
    expect(decision.retainStatutoryIds.sort()).toEqual(['flight', 'spray', 'vet'])
  })

  test('on a holding without an owner only a legal hold outlasts the legal period', () => {
    const grounded = { ...flight(35, 0), logId: 'g', flownAt: daysAgo(STATUTORY_RETENTION.flightLogs.minDays + 5), groundingRequired: true }
    opsKvSet(FLEET_BLACKBOX_NS, '35:grounded', grounded, null)
    opsKvSet(FLEET_BLACKBOX_NS, '35:held', { ...grounded, legalHold: true }, null)
    opsKvSet(FLEET_BLACKBOX_NS, '35:recent', { ...grounded, flownAt: daysAgo(20) }, null)
    opsKvSet(FLEET_BLACKBOX_NS, '36:grounded', grounded, null)

    expect(sweepUnownedStatutoryRecords(new Set(['36']))).toEqual({ scanned: 3, purged: 1, held: 1 })
    expect(opsKvRows(FLEET_BLACKBOX_NS).map(row => row.key).sort()).toEqual(['35:held', '35:recent', '36:grounded'])
  })

  test('errors and failed jobs go after 90 days, whichever way their time was stored', async () => {
    const now = Date.now()
    const marker = `retention-test-${now}`
    const sqlite = (days: number) => new Date(now - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
    for (const created_at of [sqlite(91), daysAgo(91), sqlite(89), daysAgo(89)])
      await db.insertInto('errors').values({ type: marker, message: 'x', created_at }).execute()
    await db.insertInto('failed_jobs').values({ queue: marker, exception: 'x', created_at: daysAgo(91) }).execute()

    expect(await purgeDiagnostics(now)).toBeGreaterThanOrEqual(3)
    expect(await db.selectFrom('errors').select(['id']).where('type', '=', marker).execute()).toHaveLength(2)
    expect(await db.selectFrom('failed_jobs').select(['id']).where('queue', '=', marker).execute()).toHaveLength(0)
    await db.deleteFrom('errors').where('type', '=', marker).execute()
  })
})
