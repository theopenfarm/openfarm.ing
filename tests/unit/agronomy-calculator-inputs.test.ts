import { describe, expect, it } from 'bun:test'
import FieldScienceAction from '../../app/Actions/Agronomy/FieldScienceAction'
import * as spray from '../../app/Actions/Agronomy/SprayComplianceAction'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { OPEN_CALCULATORS } from '../support/calculator-requests'
import { callAction } from '../support/call-action'


describe('calculators that need no sign-in', () => {
  it.each(OPEN_CALCULATORS)('%s refuses an empty request and answers a complete one', async (path, action, body) => {
    const required = (assessmentRequestSchema(path) as { required?: string[] } | undefined)?.required ?? []
    const empty = await callAction(action, {})
    expect(empty.status).toBe(422)
    expect(empty.body.ok).toBe(false)
    expect(empty.body.missingFields).toEqual(required)
    expect(empty.body.data).toBeUndefined()

    const complete = await callAction(action, body)
    expect([complete.status, complete.body.error]).toEqual([200, undefined])
    expect(complete.body.data).toBeDefined()

    // Each one it calls required is one it cannot answer without.
    for (const key of required)
      expect([key, (await callAction(action, { ...body, [key]: undefined })).status]).toEqual([key, 422])
  })
})

describe('requests that are only half there', () => {
  it('takes no half position or half reading for the spray window', async () => {
    const site = { airTempC: 18, relativeHumidityPercent: 60 }
    expect((await callAction(spray.WeatherWindowAction, { latitude: 48.6, longitude: 12.2 })).status).toBe(200)
    for (const body of [{ latitude: 48.6 }, { ...site, longitude: 12.2 }, { airTempC: 18 }, { latitude: 48.6, longitude: 12.2, relativeHumidityPercent: 60 }])
      expect([body, (await callAction(spray.WeatherWindowAction, body)).status]).toEqual([body, 422])
  })

  it('asks for every bee fact once a bee class is named', async () => {
    const bees = {
      airTempC: 18, relativeHumidityPercent: 60, beeClass: 'B4', cropFloweringOrHoneydew: true, floweringWeedsInField: false, localHour24: 14,
      tankMixContainsPyrethroid: false, tankMixContainsAzoleFungicide: false, tankMixContainsOtherInsecticide: false,
    }
    expect((await callAction(spray.WeatherWindowAction, bees)).body.data.beeProtection.allowed).toBe(true)
    for (const key of ['cropFloweringOrHoneydew', 'floweringWeedsInField', 'localHour24', 'tankMixContainsPyrethroid', 'tankMixContainsAzoleFungicide', 'tankMixContainsOtherInsecticide'])
      expect((await callAction(spray.WeatherWindowAction, { ...bees, [key]: undefined })).body.missingFields).toEqual([key])
  })

  it('refuses a field block with a gap instead of leaving the block out', async () => {
    const compaction = { rainfallLast72hMm: 5, topsoilMoisturePercent: 22, clayPercent: 20, machineryAxleLoadTonnes: 6 }
    const refused = await callAction(FieldScienceAction, { compaction, frost: { airTempAt1_5mC: 1 } })
    expect([refused.status, Object.keys(refused.body.invalidFields)]).toEqual([422, ['frost']])
  })
})
