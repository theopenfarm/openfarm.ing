import type { LonLat } from '../../app/Support/geospatial/parcel-import'
import { describe, expect, test } from 'bun:test'
import { surveySpec } from '../../app/Support/drone/payload-surveys'
import { planSurveyRoute } from '../../app/Support/drone/survey-route'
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
})
