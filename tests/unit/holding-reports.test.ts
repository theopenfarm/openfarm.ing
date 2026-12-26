import { expect, test } from 'bun:test'
import { nutrientTotals, passSummary } from '../../app/Support/agronomy/holding-report'
import { computeSustainabilityLedger } from '../../app/Support/agronomy/sustainability'
import { detectionIds, detectionStatus, coordinates } from '../../app/Support/detection-workflow'
import { fieldSchedule, isCapabilityInSeason, surveyStatus } from '../../app/Support/flight-cadence'
import { measuredCertificate } from '../../app/Support/security/measured-readiness'

test('calendar cadence distinguishes cancelled, postponed, pending and completed missions by field', () => {
  const now = new Date('2026-01-04T03:00:00Z')
  const due = (status: string, field = 1) => fieldSchedule('scouting', 1, 7, [{ status, field_id: field, purpose: 'scouting', flown_at: '2026-01-01T23:59:00Z', updated_at: now.toISOString() }], now)
  expect(due('scheduled').pending).toBe(true)
  expect(due('cancelled').due).toBe('2026-01-11')
  expect(due('cancelled').flights).toBe(0)
  expect(due('weather_cancelled').dueNow).toBe(true)
  // 23:59 UTC on 1 January is the first hour of 2 January on the farm.
  expect(due('complete')).toMatchObject({ due: '2026-01-09', lastFlown: '2026-01-02' })
  expect(due('complete', 2).dueNow).toBe(true)
  // A flight that covered less than half the field leaves it due, soon but not the next morning.
  expect(due('partial')).toMatchObject({ due: '2026-01-04', dueNow: true, flights: 0, lastFlown: '' })
  expect(['complete', 'failed'].map(status => surveyStatus({ status, hectares_covered: 4, planned_hectares: 10 }))).toEqual(['partial', 'failed'])
  expect([5, 0, null].map(covered => surveyStatus({ status: 'complete', hectares_covered: covered, planned_hectares: 10 }))).toEqual(['complete', 'complete', 'complete'])
  expect(fieldSchedule('wildlife-rescue', 1, 7, [], now).due).toBe('2026-04-01')
  // History grouped by status: one row stands for every mission it counts.
  const grouped = fieldSchedule('scouting', 1, 7, [
    { status: 'complete', field_id: 1, purpose: 'scouting', flown_at: '2026-01-01T23:59:00Z', total: 5 },
    { status: 'cancelled', field_id: 1, purpose: 'scouting', updated_at: '2025-12-20T10:00:00Z', total: 2 },
  ], now)
  expect(grouped.flights).toBe(5)
})

test('a season and a due day begin at midnight on the farm, not in UTC', () => {
  // 22:30 UTC on 31 March is 00:30 on 1 April in Berlin.
  const night = new Date('2026-03-31T22:30:00Z')
  expect(isCapabilityInSeason('wildlife-rescue', night)).toBe(true)
  expect(isCapabilityInSeason('wildlife-rescue', new Date('2026-03-31T21:30:00Z'))).toBe(false)
  expect(isCapabilityInSeason('wildlife-rescue', new Date('2026-07-31T22:30:00Z'))).toBe(false)
  expect(fieldSchedule('wildlife-rescue', 1, 7, [], night)).toMatchObject({ due: '2026-04-01', dueNow: true })
  const flown = [{ status: 'complete', field_id: 1, purpose: 'scouting', flown_at: '2026-03-25T10:00:00Z' }]
  expect(fieldSchedule('scouting', 1, 7, flown, night)).toMatchObject({ due: '2026-04-01', dueNow: true })
})

test('bulk IDs are unique before applying the limit and missing coordinates stay unknown', () => {
  expect(detectionIds([...Array(101).fill(1), '2'])).toEqual([1, 2])
  expect(detectionIds(Array.from({ length: 101 }, (_, i) => i + 1))).toEqual([])
  expect(detectionStatus('reopen')).toBe('open')
  expect(coordinates(null, 14)).toBeNull()
  expect(coordinates(0, 0)).toEqual([0, 0])
})

test('two parcels at 50 kg add up to 100 kg and overlap stays unknown for partial passes', () => {
  const passes = [1, 2].map(fieldId => ({ fieldId, hectares: 1, nitrogenKg: 50 }))
  const areas = new Map([[1, 1], [2, 2]])
  expect(nutrientTotals(passes).mineralNitrogenKg).toBe(100)
  expect(nutrientTotals([]).mineralNitrogenKg).toBeNull()
  expect(passSummary([...passes, passes[0]!], areas)).toMatchObject({ applied: 3, unique: 2 })
  expect(passSummary([...passes, passes[1]!], areas).unique).toBeNull()
  // A full pass recorded as 0.1 + 0.2 ha still covers a 0.3 ha field.
  const field = new Map([[3, 0.3]])
  const full = { fieldId: 3, hectares: 0.1 + 0.2, nitrogenKg: null }
  expect(passSummary([full, { fieldId: 3, hectares: 0.1, nitrogenKg: null }], field).unique).toBeCloseTo(0.3, 12)
  const ledger = computeSustainabilityLedger({ farmName: 'F', totalHectares: 10, scoutedHectares: 10, treatedHectares: 0, detectionsTotal: 0, detectionsTreated: 0 })
  expect(ledger.duengeverordnungCompliant).toBeNull()
  // Without a spray on record, nothing is claimed about what stayed unsprayed.
  expect(computeSustainabilityLedger({ farmName: 'F', totalHectares: 10, scoutedHectares: 10, treatedHectares: 0, detectionsTotal: 0, detectionsTreated: 0, treatmentsRecorded: false })).toMatchObject({ coverageVerified: false, unsprayedSharePercent: 0, inputCostSavedEur: 0 })
})

test('insurer evidence requires fresh, named readings tied to an online asset', () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const sensor = { id: 1, status: 'online', kind: 'fence_energiser', batteryPercent: 100, lastReading: '9' }
  const overview = { sensors: [sensor], permit: { soraExpiresAt: '2027-01-01', gdprSignageVerifiedAt: '2025-12-31' }, zone: { zoneDigestSha256: '0'.repeat(64) } }
  const read = () => measuredCertificate('Farm', overview as any, now)
  expect(read().certificate).toBeNull()
  expect(read().drill.missing).toContain('otaSignatureValid')
  const reading = { assetId: 1, measuredAt: now.toISOString(), fenceVoltageKv: 2, secondarySimHealthy: true, outOfBandLorawanHealthy: true,
    otaSignatureValid: false, tpmAttestationValid: true, privacyMaskDigestValid: true }
  sensor.lastReading = JSON.stringify({ ...reading, assetId: 2 })
  expect(read().drill.missing).toContain('fenceVoltageKv')
  sensor.lastReading = JSON.stringify({ ...reading, measuredAt: '2024-01-01' })
  expect(read().drill.missing).toContain('fenceVoltageKv')
  sensor.lastReading = JSON.stringify(reading)
  overview.sensors.push({ ...sensor, id: 2, kind: 'ups_power', lastReading: JSON.stringify({ assetId: 2, measuredAt: now.toISOString(), upsBatteryPercent: 90 }) })
  expect(read().drill.checks.filter(c => !c.pass).map(c => c.id)).toEqual(['fence', 'tpm_ota'])
})
