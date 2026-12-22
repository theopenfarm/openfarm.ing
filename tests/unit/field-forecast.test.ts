import type { ForecastPoint } from '../../app/Support/agronomy/field-forecast'
import { describe, expect, test } from 'bun:test'
import { fieldForecast, planFrostNights, planSprayWindows, sprayBlockers } from '../../app/Support/agronomy/field-forecast'

const HOUR = 3_600_000
const ZONE = 'Europe/Berlin'
const start = Date.UTC(2026, 4, 12, 4) // 06:00 in Berlin
const good = { airTempC: 18, upperAirTempC: 17, relativeHumidityPercent: 60, dewPointC: 10, rainMm: 0, gustSpeedMs: 4, windSpeedMs: 2, visibilityM: 20_000 }
const hours = (count: number, change: (i: number) => Partial<ForecastPoint> = () => ({})) =>
  Array.from({ length: count }, (_, i): ForecastPoint => ({ atMs: start + i * HOUR, ...good, ...change(i) }))

describe('spray windows', () => {
  test('names what rules an hour out, and nothing when it is fine', () => {
    const judge = (change: Partial<ForecastPoint>) => {
      const [a, b] = hours(2, () => change)
      return sprayBlockers(a!, b!)
    }
    expect(judge({})).toEqual([])
    expect(judge({ windSpeedMs: 6, gustSpeedMs: 9 })).toEqual(['wind'])
    expect(judge({ rainMm: 0.2 })).toEqual(['rain'])
    expect(judge({ upperAirTempC: 19 })).toEqual(['inversion'])
    expect(judge({ airTempC: 5, upperAirTempC: 4, relativeHumidityPercent: 97, dewPointC: 4.6 })).toEqual(['damp'])
    expect(judge({ airTempC: 29, upperAirTempC: 28, relativeHumidityPercent: 40, dewPointC: 14 })).toEqual(['warm_dry'])
  })

  test('counts rain and gusts in the hour before the reading, and the dry hours that follow', () => {
    // Rain reported at 12:00 fell from 11:00, so the window ends at 11:00.
    const { windows, blockers } = planSprayWindows(hours(12, i => ({ rainMm: i === 6 ? 1 : 0 })), [], start, ZONE)
    expect(windows.map(w => [(w.fromMs - start) / HOUR, (w.untilMs - start) / HOUR])).toEqual([[0, 5], [6, 11]])
    expect(windows[0]).toMatchObject({ dryHoursAfter: 0, dryToForecastEnd: false })
    expect(windows[1]).toMatchObject({ dryHoursAfter: 0, dryToForecastEnd: true })
    expect(blockers).toEqual(['rain'])
    const later = planSprayWindows(hours(12, i => i >= 4 && i < 8 ? { windSpeedMs: 7, gustSpeedMs: 9 } : { rainMm: i === 10 ? 1 : 0 }), [], start, ZONE).windows[0]!
    expect(later).toMatchObject({ dryHoursAfter: 6, dryToForecastEnd: false })
  })

  test('starts now, not in the past, and does not bridge a missing hour', () => {
    const now = start + 2.5 * HOUR
    const points = hours(8).filter((_, i) => i !== 5)
    expect(planSprayWindows(points, [], now, ZONE).windows.map(w => [w.fromMs, w.untilMs])).toEqual([[now, start + 4 * HOUR], [start + 6 * HOUR, start + 7 * HOUR]])
  })

  test('gives the part after sunset and before 23:00 local time for B2 products', () => {
    const sunset = Date.UTC(2026, 4, 12, 18, 58)
    const [evening] = planSprayWindows(hours(20), [sunset], start, ZONE).windows
    expect(evening!.afterBeeFlight).toEqual({ fromMs: sunset, untilMs: Date.UTC(2026, 4, 12, 21) })
    expect(planSprayWindows(hours(6), [sunset], start, ZONE).windows[0]!.afterBeeFlight).toBeNull()
  })
})

test('frost nights run from noon to noon and say how close they come', () => {
  const temps = (i: number) => i === 22 ? -1.5 : i === 23 ? 0 : i === 46 ? 1.4 : 9
  const nights = planFrostNights(hours(60, i => ({ airTempC: temps(i) })), start, ZONE)
  expect(nights).toEqual([
    { day: '2026-05-12', lowestC: -1.5, lowestAtMs: start + 22 * HOUR, hoursBelowZero: 2, level: 'frost' },
    { day: '2026-05-13', lowestC: 1.4, lowestAtMs: start + 46 * HOUR, hoursBelowZero: 0, level: 'near_frost' },
  ])
  expect(planFrostNights(hours(60), start, ZONE)).toEqual([])
})

test('no plan is given from a forecast that cannot be read', async () => {
  const time = ['2026-05-12T04:00', '2026-05-12T05:00', '2026-05-12T06:00']
  const all = (value: number) => time.map(() => value)
  const body = {
    utc_offset_seconds: 0,
    hourly: { time, temperature_2m: all(18), temperature_80m: all(17), relative_humidity_2m: all(60), dew_point_2m: all(10), precipitation: all(0), wind_speed_10m: all(2), wind_gusts_10m: all(4), visibility: all(20_000) },
    hourly_units: { temperature_2m: '°C', temperature_80m: '°C', relative_humidity_2m: '%', dew_point_2m: '°C', precipitation: 'mm', wind_speed_10m: 'm/s', wind_gusts_10m: 'm/s', visibility: 'm' },
    daily: { sunset: ['2026-05-12T18:58'] },
  }
  let asked = ''
  const load = (lat: number, json: unknown, status = 200) => fieldForecast(lat, 10.123456, { timeZone: ZONE, now: new Date(start), fetchImpl: Object.assign(async (url: unknown) => {
    asked = String(url)
    return Response.json(json, { status })
  }, { preconnect: fetch.preconnect }) as typeof fetch })
  expect((await load(50.123456, body))?.sprayWindows).toHaveLength(1)
  expect(asked).toContain('latitude=50.12&longitude=10.12&')
  expect(await load(51, { ...body, hourly: { ...body.hourly, visibility: all(Number.NaN) } })).toBeNull()
  expect(await load(52, { ...body, hourly_units: { ...body.hourly_units, wind_gusts_10m: 'km/h' } })).toBeNull()
  expect(await load(53, {}, 503)).toBeNull()
  asked = ''
  expect(await fieldForecast(0, 0, { timeZone: ZONE })).toBeNull()
  expect(asked).toBe('')
})
