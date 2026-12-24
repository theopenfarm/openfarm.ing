import type { FieldSeasonRow } from '../../app/Support/agronomy/field-seasons'
import type { ForecastHour, ForecastPoint } from '../../app/Support/agronomy/field-forecast'
import { describe, expect, test } from 'bun:test'
import { labelPlace } from '../../app/Support/aerial/property'
import { forecastHours } from '../../app/Support/agronomy/field-forecast'
import { blockedHours, forecastDays, temperatureCurve } from '../../app/Support/agronomy/forecast-days'
import { cropFamily, rotationGrid } from '../../app/Support/agronomy/rotation-grid'
import { severityRows, severityTally } from '../../app/Support/insights'

const HOUR = 3_600_000
const ZONE = 'Europe/Berlin'
const midnight = Date.UTC(2026, 4, 11, 22) // 00:00 on 12 May in Berlin
const ahead = (count: number, from = midnight, change: (i: number) => Partial<ForecastHour> = () => ({})) =>
  Array.from({ length: count }, (_, i): ForecastHour => ({ atMs: from + i * HOUR, airTempC: 12, rainMm: 0, gustSpeedMs: 3, blockers: [], ...change(i) }))

describe('the forecast as a calendar', () => {
  test('puts each hour on its local day and says which are good', () => {
    const [today, tomorrow] = forecastDays(ahead(30, midnight, i => i < 8 ? { blockers: ['damp', 'wind'], rainMm: 0.2, airTempC: 4 } : {}), midnight + 6.5 * HOUR, ZONE)
    expect(today!.day).toBe('2026-05-12')
    expect(today!.cells.map(cell => cell.state).join(' ')).toBe(`${'past '.repeat(6)}blocked blocked${' open'.repeat(16)}`)
    // What is over no longer counts, neither as weather nor as a chance.
    expect(today).toMatchObject({ openHours: 16, lowestC: 4, highestC: 12, rainMm: 0.4 })
    expect(tomorrow!.cells.filter(cell => cell.state === 'unknown')).toHaveLength(18)
    expect(blockedHours([today!, tomorrow!])).toEqual([{ blocker: 'damp', hours: 2 }, { blocker: 'wind', hours: 2 }])
  })

  test('leaves out a day that is over and survives both clock changes', () => {
    expect(forecastDays(ahead(24), midnight + 24 * HOUR, ZONE)).toEqual([])
    const autumn = Date.UTC(2026, 9, 24, 22)
    const [back] = forecastDays(ahead(25, autumn, i => i === 3 ? { blockers: ['rain'] } : {}), autumn, ZONE)
    expect(back!.cells[2]!.state).toBe('blocked')
    expect(back!.openHours).toBe(23)
    const spring = Date.UTC(2026, 2, 28, 23)
    expect(forecastDays(ahead(23, spring), spring, ZONE)[0]!.cells[2]!.state).toBe('unknown')
  })

  test('takes rain and gusts from the reading that ends the hour, and skips a gap', () => {
    const point = (i: number, rainMm = 0): ForecastPoint => ({ atMs: midnight + i * HOUR, airTempC: 18, upperAirTempC: 17, relativeHumidityPercent: 60, dewPointC: 10, rainMm, gustSpeedMs: 4, windSpeedMs: 2, visibilityM: 20_000 })
    expect(forecastHours([point(0), point(1, 1), point(3), point(4)]).map(hour => [(hour.atMs - midnight) / HOUR, hour.rainMm, hour.blockers])).toEqual([[0, 1, ['rain']], [3, 0, []]])
  })

  test('draws the temperature with freezing on the scale when it is near', () => {
    const cold = temperatureCurve(ahead(49, midnight, i => ({ airTempC: i === 24 ? -2 : 6 })), midnight, ZONE)!
    expect(cold.ticks.map(tick => tick.value)).toEqual([10, 5, 0, -5])
    expect(cold.frost).toBeCloseTo(66.67, 1)
    expect(cold.lowest).toMatchObject({ value: -2, left: 50, top: 80 })
    expect(cold.days).toEqual([{ day: '2026-05-13', left: 50 }, { day: '2026-05-14', left: 100 }])
    expect(temperatureCurve(ahead(5, midnight, () => ({ airTempC: 24 })), midnight, ZONE)!.frost).toBeNull()
    expect(temperatureCurve(ahead(1), midnight, ZONE)).toBeNull()
  })
})

describe('the crop rotation', () => {
  const season = (fieldId: number, year: number, crop: string, yield_t_ha: number | null) => ({ id: 1, fieldId, year, crop, yield_t_ha }) as FieldSeasonRow
  const fields = new Map([[1, 'Nord'], [2, 'Süd'], [3, 'Neu']])

  test('knows a crop family in all three languages', () => {
    const names = { cereal: ['winter wheat', 'Wintergerste', 'winterrogge', 'spring barley', 'oats'], maize: ['grain maize', 'Silomais', 'snijmaïs', 'snijmais'], oilseed: ['oilseed rape', 'Winterraps', 'koolzaad'], root: ['sugar beet', 'Zuckerrüben', 'aardappelen', 'uien'], legume: ['field beans', 'Erbsen', 'veldbonen', 'klaver'], grass: ['permanent grassland', 'Dauerwiese', 'ryegrass', 'Weidelgras'], other: ['grapes', 'peach', 'hops'] }
    for (const [family, crops] of Object.entries(names))
      expect(crops.map(crop => `${crop}: ${cropFamily(crop)}`)).toEqual(crops.map(crop => `${crop}: ${family}`))
  })

  test('reads across the years, measures against the best and flags a repeat', () => {
    const { years, rows, families, repeated } = rotationGrid([season(1, 2024, 'winter wheat', 8), season(1, 2025, 'Winter Wheat ', 6), season(2, 2026, 'sugar beet', 79), season(9, 2019, 'hops', 1)], fields)
    expect(years).toEqual([2024, 2025, 2026])
    expect(rows.map(row => row.name)).toEqual(['Nord', 'Süd'])
    expect(rows[0]!.years.map(crops => crops.map(crop => [crop.share, crop.repeated]))).toEqual([[[100, false]], [[75, true]], []])
    // One harvest has nothing to be measured against.
    expect(rows[1]!.years[2]![0]!.share).toBeNull()
    expect(families).toEqual(['cereal', 'root'])
    expect(repeated).toBe(1)
  })

  test('shows five years at most, and nothing without seasons', () => {
    expect(rotationGrid([season(1, 2010, 'oats', 5), season(1, 2026, 'oats', 5)], fields).years).toEqual([2022, 2023, 2024, 2025, 2026])
    expect(rotationGrid([], fields)).toEqual({ years: [], rows: [], families: [], repeated: 0 })
  })
})

test('findings are stacked worst first, on one scale for bars under each other', () => {
  const count = (fieldId: number, severity: string, n: number) => ({ fieldId, kind: 'weed', severity, count: n })
  const counts = [count(1, 'low', 3), count(1, 'high', 1), count(2, 'medium', 2), count(2, 'unheard-of', 6)]
  expect(severityTally(counts).parts.map(part => [part.severity, part.count])).toEqual([['high', 1], ['medium', 2], ['low', 9]])
  expect(severityRows(counts, 'fieldId').map(row => [row.key, row.total, row.parts.reduce((sum, part) => sum + part.width, 0)])).toEqual([[2, 8, 100], [1, 4, 50]])
  expect(severityTally([])).toEqual({ total: 0, parts: [] })
})

test('a field\'s label moves off a finding but never out of the field', () => {
  const square = [[0, 0], [400, 0], [400, 400], [0, 400]] as const
  expect(labelPlace([200, 200], square, [])).toEqual([200, 200])
  expect(labelPlace([200, 200], square, [[220, 200]])).toEqual([200, 130])
  expect(labelPlace([200, 20], [[0, 0], [400, 0], [400, 40], [0, 40]], [[200, 20]])[1]).toBe(20)
})
