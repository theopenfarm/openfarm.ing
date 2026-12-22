import { describe, expect, it } from 'bun:test'
import { StorageHazardEvaluateAction } from '../../app/Actions/Security/Wave8SecurityAction'
import { buildGroundedFarmBriefing } from '../../app/Support/agronomy/farm-copilot'
import { evaluateStorageHazard } from '../../app/Support/security/storage-hazard'
import { callAction } from '../support/call-action'

const pit = { facilityKind: 'slurry_pit', facilityName: 'Pit' } as const
const cleanAir = { h2sPpm: 0, o2Pct: 20.9, ch4LelPct: 0, nh3Ppm: 2 }
const silo = { facilityKind: 'grain_silo', facilityName: 'Silo' } as const
const dryGrain = { grainMoisturePct: 13, grainTempC: 15, tempRiseCPerWeek: 0.2, coPpm: 1 }

describe('slurry pit air', () => {
  it('is cleared only on real, clean readings', () => {
    expect(evaluateStorageHazard({ ...pit, ...cleanAir })).toMatchObject({ severity: 'normal', humanEntryLockout: false, assessed: true, notMeasured: [] })
  })

  it('locks people out when H2S or O2 is missing, unreadable or impossible', () => {
    for (const bad of [undefined, Number.NaN, 'abc', -1, Number.POSITIVE_INFINITY]) {
      for (const key of ['h2sPpm', 'o2Pct']) {
        const result = evaluateStorageHazard({ ...pit, ...cleanAir, [key]: bad } as never)
        expect(result, `${key}=${bad}`).toMatchObject({ severity: 'critical_lockout', humanEntryLockout: true, assessed: false, notMeasured: [key] as never })
        expect(result.recommendedActions[0]).toStartWith('Do not enter: not measured')
      }
    }
    expect(evaluateStorageHazard(pit).notMeasured).toEqual(['h2sPpm', 'o2Pct', 'ch4LelPct', 'nh3Ppm'])
  })

  it('still reports a lethal reading beside a dead sensor', () => {
    const result = evaluateStorageHazard({ ...pit, h2sPpm: 40 })
    expect(result.reasons.join(' ')).toContain('Lethal H2S')
    expect(result.recommendedActions.join(' ')).toContain('Evacuate')
  })

  it('does not call the pit safe when methane was not measured', () => {
    const result = evaluateStorageHazard({ ...pit, h2sPpm: 0, o2Pct: 20.9 })
    expect(result.severity).toBe('advisory')
    expect(result.reasons).toEqual(['Not measured: methane (CH4), ammonia (NH3).'])
  })

  it('does not trust more oxygen than air holds', () => {
    expect(evaluateStorageHazard({ ...pit, ...cleanAir, o2Pct: 60 }).humanEntryLockout).toBe(true)
  })
})

describe('silo and cold store', () => {
  it('keeps people out of a silo whose oxygen was not measured', () => {
    expect(evaluateStorageHazard({ ...silo, ...dryGrain })).toMatchObject({ severity: 'advisory', humanEntryLockout: true, notMeasured: ['o2Pct'] })
    expect(evaluateStorageHazard({ ...silo, ...dryGrain, o2Pct: 20.8 })).toMatchObject({ severity: 'normal', humanEntryLockout: false })
    expect(evaluateStorageHazard({ ...silo, ...dryGrain, o2Pct: 12 }).severity).toBe('critical_lockout')
  })

  it('assesses nothing without the grain or store readings', () => {
    for (const key of Object.keys(dryGrain))
      expect(evaluateStorageHazard({ ...silo, ...dryGrain, o2Pct: 20.8, [key]: undefined }), key).toMatchObject({ assessed: false, severity: 'critical_lockout' })
    expect(evaluateStorageHazard({ facilityKind: 'cold_store', facilityName: 'Store', storeTempC: 4 })).toMatchObject({ assessed: false, severity: 'critical_lockout' })
    expect(evaluateStorageHazard({ facilityKind: 'cold_store', facilityName: 'Store', storeTempC: 4, targetMinC: 3, targetMaxC: 7 })).toMatchObject({ assessed: true, severity: 'normal', notMeasured: ['doorOpenMinutes'] })
  })

  it('does not judge an unknown kind of facility as a cold store', () => {
    expect(evaluateStorageHazard({ facilityKind: 'biogas', facilityName: 'X', storeTempC: 4, targetMinC: 3, targetMaxC: 7 } as never)).toMatchObject({ assessed: false, humanEntryLockout: true })
  })
})

describe('the endpoint', () => {
  const post = (body: Record<string, unknown>) => callAction(StorageHazardEvaluateAction, body)

  it('refuses a dead sensor and says to stay out', async () => {
    for (const body of [
      {},
      { facilityKind: 'slurry_pit' },
      { ...pit, ...cleanAir, h2sPpm: 'abc' },
      { ...pit, ...cleanAir, h2sPpm: '' },
      { ...pit, ...cleanAir, o2Pct: -3 },
      { ...pit, ...cleanAir, ch4LelPct: 'n/a' },
      { ...pit, ...cleanAir, facilityKind: 'pit' },
      { ...silo, grainMoisturePct: 13 },
    ]) {
      const response = await post(body)
      expect(response.status, JSON.stringify(body)).toBe(422)
      expect(response.body.error).toContain('Do not enter')
    }
    expect((await post({ ...pit, h2sPpm: 1 })).body.missingFields).toEqual(['o2Pct'])
  })

  it('answers a complete set of readings', async () => {
    expect((await post({ ...pit, ...cleanAir })).body.data.severity).toBe('normal')
    expect((await post({ ...pit, ...cleanAir, h2sPpm: 12 })).body.data.humanEntryLockout).toBe(true)
  })
})

describe('the farm briefing', () => {
  const slurry = (readings: Record<string, number>) => buildGroundedFarmBriefing({ farmId: 1, farmName: 'Hof', ...readings })
    .items.find(item => item.category === 'storage_safety')

  it('never calls the pit safe on one gas', () => {
    expect(slurry({ slurryH2sPpm: 1 })).toMatchObject({ severity: 'block', headline: 'Slurry pit air not measured: do not enter' })
    expect(slurry({ slurryH2sPpm: Number.NaN, slurryO2Pct: 20.9 })?.severity).toBe('block')
    expect(slurry({ slurryH2sPpm: 1, slurryO2Pct: 20.9 })).toMatchObject({ severity: 'advisory' })
    expect(slurry({})).toBeUndefined()
  })
})
