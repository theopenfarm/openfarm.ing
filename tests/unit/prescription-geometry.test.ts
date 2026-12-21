import { expect, test } from 'bun:test'
import type { IsoxmlPrescriptionRequest } from '../../app/Support/agronomy/isoxml'
import { generateSignedIsoxmlBundle } from '../../app/Support/agronomy/isoxml'
import { computeGeodesicHectares, parseParcelBoundary, projectHolding } from '../../app/Support/geospatial/parcel-import'

const box = (x: number, width = 0.002, y = 48, height = 0.002): [number, number][] => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]]
const polygon = box(12)
const areaHa = computeGeodesicHectares(polygon)
const zone = { zoneId: 'z1', ratePerHa: 1.2, unit: 'l_ha' as const, waterwayDistanceM: 20, polygon, areaHa }
const base: IsoxmlPrescriptionRequest = { fieldBoundary: polygon, fieldHectares: areaHa, farmId: 1, fieldId: 2, fieldName: 'F', farmName: 'H', crop: 'grass',
  productName: 'P', productKind: 'plant_protection', zones: [zone] }

test('only complete distinct in-field polygons and supported units can be signed', () => {
  const sign = (zones: any) => generateSignedIsoxmlBundle({ ...base, zones })
  for (const bad of [null, [], [null], [{ ...zone, zoneId: '' }], [{ ...zone, unit: 'kg_n_ha' }],
    [{ ...zone, polygon: undefined }], [{ ...zone, polygon: box(11) }], [{ ...zone, polygon: box(12, 0) }],
    [zone, { ...zone, zoneId: 'z2', ratePerHa: 0 }], [zone, zone],
    [...Array.from({ length: 200 }, (_, i) => ({ ...zone, zoneId: String(i) })), { ...zone, ratePerHa: 999 }]])
    expect(sign(bad).ok).toBe(false)
  const result = sign([zone])
  expect(result.ok).toBe(true)
  if (result.ok) {
    expect(result.taskDataXml).toContain('PDV A="0001" B="12000"')
    // Each reference sits in the attribute ISO 11783-10 gives it.
    expect(result.taskDataXml).toMatch(/<TSK A="TSK2" B="[^"]*" D="FRM1" E="PFD2" G="1" H="0">/)
    expect(result.taskDataXml).toMatch(/<PFD A="PFD2" C="F" D="\d+" F="FRM1" G="CTP1">/)
    // The field outline is a partfield boundary (1); each zone's outline a treatment zone (2).
    expect(result.taskDataXml).toMatch(/<PFD [^>]+>\s*<PLN A="1">/)
    expect(result.taskDataXml).toMatch(/<TZN A="1" B="z1">\s*<PLN A="2">/)
  }
  const mass = generateSignedIsoxmlBundle({ ...base, productKind: 'nitrogen_fertiliser', nitrogenFraction: 0.25, nitrogenRequirementKgHa: 180,
    seasonNitrogenAppliedKgHa: 30, zones: [{ ...zone, ratePerHa: 50, unit: 'kg_n_ha' }] })
  expect(mass.ok).toBe(true)
  if (mass.ok)
    expect(mass.taskDataXml).toContain('PDV A="0006" B="20000"')
})

test('world geometry, holes, complete import limits and invalid KML vertices', () => {
  const parse = (rings: unknown[]) => parseParcelBoundary(JSON.stringify({ type: 'Polygon', coordinates: rings }))
  const hole = box(12.0005, 0.0005, 48.0005, 0.0005)
  expect(parse([polygon, box(10)]).ok).toBe(false)
  expect(parse([polygon, hole, hole]).ok).toBe(false)
  const a = parse([polygon, hole])
  const b = parse([box(17)])
  expect(a.ok && b.ok).toBe(true)
  if (a.ok && b.ok) {
    expect(a.parcels[0]!.hectares).toBeLessThan(areaHa)
    const frame = projectHolding([a.parcels[0]!, b.parcels[0]!])
    expect(frame.parcels[0]!.holes.length).toBe(1)
    expect((frame.parcels[1]!.ring[0]![0] - frame.parcels[0]!.ring[0]![0]) * frame.metresPerUnit).toBeGreaterThan(300000)
  }
  expect(parseParcelBoundary(JSON.stringify({ type: 'MultiPolygon', coordinates: Array(26).fill([polygon]) })).ok).toBe(false)
  expect(parseParcelBoundary('<coordinates>12,48 13,48 invalid 13,49 12,49</coordinates>').ok).toBe(false)
})

test('a point of the holding plan maps back to where it was surveyed', () => {
  const frame = projectHolding([{ ring: box(12.18, 0.004, 48.62, 0.003), holes: [] }, { ring: box(12.185, 0.002, 48.62, 0.002), holes: [] }])
  for (const [lon, lat] of [[12.18, 48.62], [12.187, 48.623], [12.1825, 48.6214]] as [number, number][]) {
    const [backLon, backLat] = frame.unproject(frame.project([lon, lat]))
    expect(backLon).toBeCloseTo(lon, 9)
    expect(backLat).toBeCloseTo(lat, 9)
  }
})
