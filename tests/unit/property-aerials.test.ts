import type { GroundField } from '../../app/Support/aerial/ground'
import { describe, expect, test } from 'bun:test'
import { boxOf, groundField, groundParts, photoBox } from '../../app/Support/aerial/ground'
import { AERIAL_SOURCES, PHOTO_HEIGHT, PHOTO_WIDTH, photoRequest, sourcesFor } from '../../app/Support/aerial/sources'
import { DEMO_CAPABILITIES, DEMO_CROP_BEFORE, DEMO_CROPS, DEMO_PURPOSES } from '../../app/Support/content/demo-records'
import { featureBySlug } from '../../app/Support/content/features'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('every holding is shown from above with its fields outlined, to the people who may see them', async () => {
  await runPrivateDatabaseFixture('Property aerials', 'tests/fixtures/property-aerials.ts', 'property-aerials')
}, 240_000)

describe('the photo\'s ground', () => {
  const box = photoBox([11, 48.5, 11.002, 48.52])
  const metres = [(box[2] - box[0]) * 111_195 * Math.cos(48.51 * Math.PI / 180), (box[3] - box[1]) * 111_195]

  test('has the photo\'s shape, holds the fields and leaves room around them', () => {
    expect(metres[0]! / metres[1]!).toBeCloseTo(PHOTO_WIDTH / PHOTO_HEIGHT, 1)
    expect(box[0]).toBeLessThan(11)
    expect(box[3]).toBeGreaterThan(48.52)
    expect(boxOf(box.join(','))).toEqual(box)
    expect(['', 'x', '1,2,3', '3,2,1,4'].map(boxOf)).toEqual([null, null, null, null])
  })

  test('asks the authorities in charge, latitude first', () => {
    expect(sourcesFor([11, 48.5, 11.01, 48.51])).toContain('de-by')
    expect(sourcesFor([5.1, 52, 5.2, 52.1])).toEqual(['nl'])
    expect(sourcesFor([-70, 40, -69, 41])).toEqual([])
    const url = new URL(photoRequest(AERIAL_SOURCES.nl!, [5.1, 52, 5.2, 52.1]))
    expect(url.searchParams.get('bbox')).toBe('52,5.1,52.1,5.2')
    expect(url.protocol).toBe('https:')
  })

  test('credits every source', () => {
    for (const source of Object.values(AERIAL_SOURCES))
      expect(Boolean(source.credit && source.licence) && source.licenceUrl.startsWith('https://') && source.url.startsWith('https://')).toBe(true)
  })

  test('is not guessed for a field without a place', () => {
    const row = { id: 1, name: 'A', hectares: 5 }
    expect(groundField({ ...row, latitude: null, longitude: null })).toBeNull()
    expect(groundField({ ...row, latitude: 0, longitude: 0 })).toBeNull()
    const placed = groundField({ ...row, latitude: 48.5, longitude: 11 }) as GroundField
    expect(placed.ring).toBeNull()
    expect(groundParts([placed, { ...placed, id: 2 }])).toHaveLength(1)
  })
})

test('the demonstration records name capabilities and crops that exist', () => {
  for (const slug of [...Object.values(DEMO_PURPOSES), ...DEMO_CAPABILITIES.map(([name]) => name)])
    expect(featureBySlug(slug)?.slug).toBe(slug)
  for (const [crop, before] of Object.entries(DEMO_CROP_BEFORE))
    expect([DEMO_CROPS[crop], DEMO_CROPS[before]]).not.toContain(undefined)
})
