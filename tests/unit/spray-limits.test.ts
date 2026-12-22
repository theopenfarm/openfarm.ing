import { describe, expect, it } from 'bun:test'
import { evaluateBeeProtectionB1B4 } from '../../app/Support/agronomy/bee-protection-b1b4'
import { evaluateDeltaTSprayWindow } from '../../app/Support/agronomy/spray-compliance'
import { deltaTOf, SPRAY_LIMITS, sprayLimitBreaches } from '../../app/Support/agronomy/spray-limits'
import { evaluateWeatherWindow } from '../../app/Support/agronomy/sustainability'
import { evaluateThermalInversionSpray } from '../../app/Support/agronomy/thermal-inversion-spray'

/** The same air, asked of each of the three spray checks. */
function verdicts(temperatureC: number, humidityPct: number, windSpeedMs = 3) {
  return {
    deltaT: evaluateDeltaTSprayWindow(temperatureC, humidityPct).sprayPermitted,
    weather: evaluateWeatherWindow({ temperatureC, humidityPercent: humidityPct, windSpeedMs, gustSpeedMs: windSpeedMs + 1, rainMmH: 0, dewPointC: 0, visibilityM: 10_000, inversionPresent: false }).sprayingPermitted,
    inversion: evaluateThermalInversionSpray({ parcelName: '', tempAt2mC: temperatureC, tempAt10mC: temperatureC - 0.6, relativeHumidityPct: humidityPct, windSpeedMs, dropletSpectrum: 'coarse' }).sprayAllowed,
  }
}

const OPEN = { deltaT: true, weather: true, inversion: true }
const SHUT = { deltaT: false, weather: false, inversion: false }

/** The humidity at which this temperature has exactly the Delta-T asked for. */
function humidityFor(temperatureC: number, deltaT: number): number {
  let low = 5
  let high = 100
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2
    if (deltaTOf(temperatureC, mid) > deltaT)
      low = mid
    else
      high = mid
  }
  return (low + high) / 2
}

describe('one set of spray limits', () => {
  it('gives the three checks the same answer for the same air', () => {
    expect(verdicts(18, 60)).toEqual(OPEN)
    // Once open for the inversion check and closed for the other two.
    expect(verdicts(12, 88)).toEqual(SHUT)
    // Warm, very dry and very damp air each break a limit of their own.
    expect(verdicts(26, 60)).toEqual(SHUT)
    expect(verdicts(20, 34)).toEqual(SHUT)
    expect(verdicts(24, 91)).toEqual(SHUT)
  })

  it('compares Delta-T as measured, not as shown', () => {
    for (const [deltaT, allowed] of [[1.96, false], [1.996, false], [2.004, true]] as const) {
      const humidity = humidityFor(16, deltaT)
      expect(evaluateDeltaTSprayWindow(16, humidity).sprayPermitted).toBe(allowed)
      expect(verdicts(16, humidity)).toEqual(allowed ? OPEN : SHUT)
    }
    expect(evaluateDeltaTSprayWindow(16, humidityFor(16, 1.96)).deltaTC).toBe(1.96)
    expect(evaluateDeltaTSprayWindow(16, humidityFor(16, 1.96)).band).toBe('inversion_drift_risk')
  })

  it('names every limit that is broken', () => {
    expect(sprayLimitBreaches({ temperatureC: 34, humidityPct: 22, windSpeedMs: 5.01, gustSpeedMs: 7.01 }))
      .toEqual(['delta_t_high', 'temperature_high', 'humidity_low', 'wind_high', 'gust_high'])
    expect(sprayLimitBreaches({ temperatureC: 18, humidityPct: 60, windSpeedMs: SPRAY_LIMITS.windMaxMs, gustSpeedMs: SPRAY_LIMITS.gustMaxMs })).toEqual([])
  })

  it('closes the weather window when nobody measured for an inversion', () => {
    const air = { temperatureC: 18, humidityPercent: 60, windSpeedMs: 3, gustSpeedMs: 4, rainMmH: 0, dewPointC: 8, visibilityM: 10_000 }
    const unknown = evaluateWeatherWindow(air)
    expect(unknown.sprayingPermitted).toBe(false)
    expect(unknown.reasons).toContain('Inversion not measured: the spray window stays closed until it is.')
    expect(evaluateWeatherWindow({ ...air, inversionPresent: false }).sprayingPermitted).toBe(true)
  })

  it('does not round a slight inversion away', () => {
    const calm = { parcelName: '', tempAt2mC: 18, relativeHumidityPct: 60, dropletSpectrum: 'coarse' as const }
    expect(evaluateThermalInversionSpray({ ...calm, tempAt10mC: 18.004, windSpeedMs: 1.1 }).inversionDetected).toBe(true)
    expect(evaluateThermalInversionSpray({ ...calm, tempAt10mC: 18.304, windSpeedMs: 3 }).inversionDetected).toBe(true)
  })
})

describe('the evening window for B2 products', () => {
  const pass = {
    parcelName: '',
    productBeeClass: 'B2' as const,
    cropFlowering: true,
    floweringWeedsPresent: false,
    aphidHoneydewPresent: false,
    applicationHourLocal24: 21.2,
    tankMixContainsPyrethroid: false,
    tankMixContainsAzoleFungicide: false,
  }

  it('needs a known sunset or somebody who saw bee flight end', () => {
    expect(evaluateBeeProtectionB1B4(pass).applicationPermitted).toBe(false)
    expect(evaluateBeeProtectionB1B4({ ...pass, isAfterEveningBeeFlight: true }).applicationPermitted).toBe(true)
    expect(evaluateBeeProtectionB1B4({ ...pass, sunsetHourLocal24: 20.75 }).applicationPermitted).toBe(true)
    const midsummer = evaluateBeeProtectionB1B4({ ...pass, sunsetHourLocal24: 21.5 })
    expect(midsummer.applicationPermitted).toBe(false)
    expect(midsummer.allowedWindow).toContain('21:30')
  })
})
