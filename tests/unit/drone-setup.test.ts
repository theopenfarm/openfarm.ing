import type { LonLat } from '../../app/Support/geospatial/parcel-import'
import { describe, expect, test } from 'bun:test'
import { inSolarHours, surveySpec } from '../../app/Support/drone/payload-surveys'
import { placesOn, planSurveyRoute, routeOver } from '../../app/Support/drone/survey-route'
import { groundExclusions } from '../../app/Support/geospatial/field-exclusions'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('one code connects a drone, and it does the rest by itself', async () => {
  await runPrivateDatabaseFixture('Drone setup', 'tests/fixtures/drone-setup.ts', 'drone-setup')
}, 240_000)

describe('the route over a field', () => {
  const at = (east: number, north: number): LonLat => [11 + east / 74_600, 48 + north / 111_200]
  const metres = ([lon, lat]: LonLat): [number, number] => [(lon - 11) * 74_600, (lat - 48) * 111_200]
  const box = [at(0, 0), at(300, 0), at(300, 100), at(0, 100), at(0, 0)]
  const spec = surveySpec('rgb')

  test('covers it in lines along the long side, no wider apart than the camera sees', () => {
    const route = planSurveyRoute({ ring: box, holes: [] }, at(-20, -20), spec)!
    const ys = route.lines.map(([from, to]) => {
      const [a, b] = [metres(from), metres(to)]
      expect(Math.abs(a[1] - b[1])).toBeLessThan(1)
      expect(Math.abs(a[0] - b[0])).toBeGreaterThan(250)
      return a[1]
    }).sort((a, b) => a - b)
    expect(ys[0]!).toBeLessThanOrEqual(route.lineSpacingM)
    expect(100 - ys.at(-1)!).toBeLessThanOrEqual(route.lineSpacingM)
    for (let i = 1; i < ys.length; i++)
      expect(ys[i]! - ys[i - 1]!).toBeLessThanOrEqual(route.lineSpacingM + 0.5)
  })

  test('takes no pictures over a hole', () => {
    const hole = [at(120, 30), at(180, 30), at(180, 70), at(120, 70), at(120, 30)]
    const route = planSurveyRoute({ ring: box, holes: [hole] }, at(-20, -20), spec)!
    for (const [from, to] of route.lines) {
      const [a, b] = [metres(from), metres(to)]
      const [west, east] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])]
      const inHole = a[1] > 31 && a[1] < 69 && west < 179 && east > 121
      expect(inHole).toBe(false)
    }
  })
  // Everywhere the drone goes on a route, take-off and landing included.
  const legsOf = (route: NonNullable<ReturnType<typeof planSurveyRoute>>, start: LonLat) => {
    const stops = placesOn(route, start)
    return stops.slice(1).map((to, i): [[number, number], [number, number]] => [metres(stops[i]!), metres(to)])
  }
  const entersBox = (legs: Array<[[number, number], [number, number]]>, [west, south, east, north]: number[]) => legs.some(([a, b]) =>
    Array.from({ length: 401 }, (_, i) => [a[0] + (b[0] - a[0]) * i / 400, a[1] + (b[1] - a[1]) * i / 400])
      .some(([x, y]) => x! > west! + 1 && x! < east! - 1 && y! > south! + 1 && y! < north! - 1))
  const block = (west: number, south: number, east: number, north: number) => [at(west, south), at(east, south), at(east, north), at(west, north)]

  test('flies around a hole on its way between blocks, there and back', () => {
    const hole = [120, 10, 180, 90] as const
    const dock = at(150, -40)
    const route = planSurveyRoute({ ring: box, holes: [block(...hole)] }, dock, spec)!
    expect(route.detours.length).toBeGreaterThan(0)
    expect(entersBox(legsOf(route, dock), [...hole])).toBe(false)
    expect(route.distanceM).toBeGreaterThan(planSurveyRoute({ ring: box }, dock, spec)!.distanceM * 0.8)
  })

  test('goes around two areas that stand one behind the other', () => {
    const areas = [[100, -60, 200, -45], [80, -40, 220, -20]] as const
    const dock = at(150, -90)
    const route = planSurveyRoute({ ring: box, holes: areas.map(area => block(area[0], area[1], area[2], area[3])) }, dock, spec)!
    for (const area of areas)
      expect(entersBox(legsOf(route, dock), [...area])).toBe(false)
  })

  test('an area given twice, or overlapping another, is still left out', () => {
    const hole = [120, 30, 180, 70] as const
    const route = planSurveyRoute({ ring: box, holes: [block(...hole), block(...hole), block(150, 20, 210, 60)] }, at(-20, -20), spec)!
    const legs = legsOf(route, at(-20, -20))
    expect(entersBox(legs, [...hole])).toBe(false)
    expect(entersBox(legs, [150, 20, 210, 60])).toBe(false)
  })

  test('has no route when it stands inside an area it may not fly in, or all of the field is one', () => {
    expect(planSurveyRoute({ ring: box, holes: [block(-60, -60, -10, -10)] }, at(-20, -20), spec)).toBeNull()
    expect(planSurveyRoute({ ring: box, holes: [block(-1, -1, 301, 101)] }, at(-20, -20), spec)).toBeNull()
  })

  test('the lines left after a landing keep their order and take less time', () => {
    const whole = planSurveyRoute({ ring: box }, at(-20, -20), spec)!
    const rest = routeOver(whole.lines.slice(3), { ring: box }, at(-20, -20), spec)!
    expect(rest.lines).toEqual(whole.lines.slice(3))
    expect(rest.estimatedMinutes).toBeLessThan(whole.estimatedMinutes)
  })
})

describe('the no-fly areas of a field on the ground', () => {
  const world_geometry = JSON.stringify({ ring: [[11, 48], [11.01, 48], [11.01, 48.01]], bbox: [11, 48, 11.01, 48.01] })

  test('are placed where they were drawn, whether bare rings or labelled ones', () => {
    const corner: LonLat = [0.04, 0.96]
    const rings = groundExclusions({ world_geometry, exclusions: JSON.stringify([[corner, [0.5, 0.96], [0.5, 0.5]], { label: 'Yard', ring: [corner, [0.5, 0.96], [0.5, 0.5]] }]) })!
    expect(rings).toHaveLength(2)
    expect(rings[0]).toEqual(rings[1]!)
    expect(rings[0]![0]![0]).toBeCloseTo(11, 9)
    expect(rings[0]![0]![1]).toBeCloseTo(48, 9)
  })

  test('are none when there are none, and unknown when one cannot be read or placed', () => {
    for (const exclusions of [null, '', '[]', []])
      expect(groundExclusions({ world_geometry, exclusions })).toEqual([])
    for (const exclusions of ['{', '{}', '[[[0.1, 0.1], [0.2, 0.2]]]', '[{"label":"Yard"}]', '[[[0.1, 0.1], [0.2, null], [0.3, 0.1]]]'])
      expect(groundExclusions({ world_geometry, exclusions })).toBeNull()
    expect(groundExclusions({ world_geometry: null, exclusions: '[[[0.1, 0.1], [0.2, 0.2], [0.3, 0.1]]]' })).toBeNull()
  })
})

test('a thermal camera flies in the heat of the day by the sun, wherever it stands', () => {
  const at = (longitude: number, iso: string) => inSolarHours('thermal', longitude, new Date(`2026-07-01T${iso}:00Z`))
  // At 12 degrees east the sun stands highest around 11:12 UTC.
  expect(['10:30', '10:45', '15:10', '15:15'].map(iso => at(12, iso))).toEqual([false, true, true, false])
  expect(at(-120, '20:00')).toBe(true)
  expect(at(-120, '10:00')).toBe(false)
  expect(inSolarHours('rgb', 12, new Date('2026-07-01T05:00:00Z'))).toBe(true)
})
