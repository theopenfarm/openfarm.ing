import { describe, expect, it } from 'bun:test'
import type { LonLat } from '../../app/Support/geospatial/parcel-import'
import { prescriptionShapefile } from '../../app/Support/agronomy/shapefile'

/** The files of a stored ZIP, read through its directory as an unpacker does. */
function unzip(archive: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const end = archive.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054B50)
  const files = new Map<string, Uint8Array>()
  let at = view.getUint32(end + 16, true)
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    expect(view.getUint32(at, true)).toBe(0x02014B50)
    const [crc, size, nameLength, local] = [view.getUint32(at + 16, true), view.getUint32(at + 24, true), view.getUint16(at + 28, true), view.getUint32(at + 42, true)]
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength))
    expect(view.getUint32(local, true)).toBe(0x04034B50)
    const start = local + 30 + view.getUint16(local + 26, true)
    const content = archive.slice(start, start + size)
    expect(Bun.hash.crc32(content)).toBe(crc)
    files.set(name, content)
    at += 46 + nameLength
  }
  return files
}

describe('prescription shapefile', () => {
  // Counter-clockwise and open, as GeoJSON has it.
  const ring: LonLat[] = [[12, 48], [12.004, 48], [12.004, 48.005], [12, 48.005]]
  const zones = [
    { zoneId: 'Süd', ratePerHa: 1.25, unit: 'l_ha', areaHa: 16.5, ring },
    { zoneId: 'buffer', ratePerHa: 0, unit: 'l_ha', areaHa: 1, ring: [[12.004, 48], [12.004, 48.005], [12.005, 48.005], [12.005, 48], [12.004, 48]] as LonLat[] },
  ]
  const files = unzip(prescriptionShapefile('map-7', 'Spot Herbicide', zones, new Date('2026-05-02T10:20:30Z')))

  it('holds the five files a terminal needs under one name', () => {
    expect([...files.keys()]).toEqual(['map-7.shp', 'map-7.shx', 'map-7.dbf', 'map-7.prj', 'map-7.cpg'])
    expect(new TextDecoder().decode(files.get('map-7.prj'))).toContain('GCS_WGS_1984')
  })

  it('writes each zone as a closed clockwise polygon that the index points at', () => {
    const shp = files.get('map-7.shp')!
    const [shape, index] = [new DataView(shp.buffer), new DataView(files.get('map-7.shx')!.buffer)]
    expect([shape.getInt32(0), shape.getInt32(24) * 2, shape.getInt32(28, true), shape.getInt32(32, true)]).toEqual([9994, shp.length, 1000, 5])
    expect([36, 44, 52, 60].map(at => shape.getFloat64(at, true))).toEqual([12, 48, 12.005, 48.005])
    for (const zone of [0, 1]) {
      const at = index.getInt32(100 + zone * 8) * 2
      expect([shape.getInt32(at), shape.getInt32(at + 4), shape.getInt32(at + 44, true)]).toEqual([zone + 1, index.getInt32(104 + zone * 8), 1])
      const points = Array.from({ length: shape.getInt32(at + 48, true) }, (_, p) => [shape.getFloat64(at + 56 + p * 16, true), shape.getFloat64(at + 64 + p * 16, true)] as LonLat)
      expect(points).toHaveLength(5)
      expect(points[0]).toEqual(points[4]!)
      expect(points.slice(1).reduce((sum, [x, y], i) => sum + points[i]![0] * y - x * points[i]![1], 0)).toBeLessThan(0)
    }
  })

  it('gives every zone its rate, unit, area and product', () => {
    const dbf = files.get('map-7.dbf')!
    const view = new DataView(dbf.buffer)
    const [rows, start, width] = [view.getUint32(4, true), view.getUint16(8, true), view.getUint16(10, true)]
    expect([dbf[0], rows, dbf.length]).toEqual([3, 2, start + 2 * width + 1])
    const columns = Array.from({ length: (start - 33) / 32 }, (_, c) => dbf[32 + c * 32 + 16]!)
    const row = (i: number) => columns.map((length, c) => {
      const at = start + i * width + 1 + columns.slice(0, c).reduce((sum, before) => sum + before, 0)
      return new TextDecoder().decode(dbf.subarray(at, at + length)).trim()
    })
    expect(row(0)).toEqual(['Süd', '1.250', 'l_ha', '16.5000', 'Spot Herbicide'])
    expect(row(1)[1]).toBe('0.000')
  })
})
