import type { LonLat } from '../geospatial/parcel-import'
import { storedZip } from '../stored-zip'

/**
 * An ESRI shapefile of a prescription, for terminals that do not read ISOXML:
 * one WGS84 polygon per zone with its rate, zipped with the files it needs.
 */
export interface ShapefileZone {
  zoneId: string
  ratePerHa: number
  unit: string
  areaHa: number
  ring: readonly LonLat[]
}

const WGS84 = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]'

/** A closed outer ring runs clockwise in a shapefile. */
function outerRing(ring: readonly LonLat[]): LonLat[] {
  const [first, last] = [ring[0]!, ring[ring.length - 1]!]
  const closed = first[0] === last[0] && first[1] === last[1] ? [...ring] : [...ring, first]
  const twiceArea = closed.slice(1).reduce((sum, [x, y], i) => sum + (closed[i]![0] * y - x * closed[i]![1]), 0)
  return twiceArea > 0 ? closed.reverse() : closed
}

function bounds(points: readonly LonLat[]): [number, number, number, number] {
  const [xs, ys] = [points.map(p => p[0]), points.map(p => p[1])]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

function header(bytes: number, box: readonly number[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(100))
  view.setInt32(0, 9994)
  view.setInt32(24, bytes / 2)
  view.setInt32(28, 1000, true)
  view.setInt32(32, 5, true)
  box.forEach((value, i) => view.setFloat64(36 + i * 8, value, true))
  return new Uint8Array(view.buffer)
}

const COLUMNS: { name: string, type: 'C' | 'N', length: number, decimals: number, of: (zone: ShapefileZone, product: string) => string }[] = [
  { name: 'ZONE', type: 'C', length: 40, decimals: 0, of: zone => zone.zoneId },
  { name: 'RATE', type: 'N', length: 12, decimals: 3, of: zone => zone.ratePerHa.toFixed(3) },
  { name: 'UNIT', type: 'C', length: 10, decimals: 0, of: zone => zone.unit },
  { name: 'AREA_HA', type: 'N', length: 12, decimals: 4, of: zone => zone.areaHa.toFixed(4) },
  { name: 'PRODUCT', type: 'C', length: 120, decimals: 0, of: (_zone, product) => product },
]

/** Cut to the column's bytes without splitting a letter, and filled with spaces. */
function cell(text: string, length: number, right: boolean): Uint8Array {
  let bytes = new TextEncoder().encode(text)
  while (bytes.length > length) {
    text = [...text].slice(0, -1).join('')
    bytes = new TextEncoder().encode(text)
  }
  const out = new Uint8Array(length).fill(0x20)
  out.set(bytes, right ? length - bytes.length : 0)
  return out
}

function attributes(zones: readonly ShapefileZone[], product: string, now: Date): Uint8Array {
  const headerLength = 32 + COLUMNS.length * 32 + 1
  const recordLength = 1 + COLUMNS.reduce((sum, column) => sum + column.length, 0)
  const out = new Uint8Array(headerLength + zones.length * recordLength + 1)
  const view = new DataView(out.buffer)
  out.set([3, now.getUTCFullYear() - 1900, now.getUTCMonth() + 1, now.getUTCDate()])
  view.setUint32(4, zones.length, true)
  view.setUint16(8, headerLength, true)
  view.setUint16(10, recordLength, true)
  COLUMNS.forEach((column, i) => {
    const at = 32 + i * 32
    out.set(new TextEncoder().encode(column.name), at)
    out[at + 11] = column.type.charCodeAt(0)
    out[at + 16] = column.length
    out[at + 17] = column.decimals
  })
  out[headerLength - 1] = 0x0D
  zones.forEach((zone, row) => {
    let at = headerLength + row * recordLength
    out[at++] = 0x20
    for (const column of COLUMNS) {
      out.set(cell(column.of(zone, product), column.length, column.type === 'N'), at)
      at += column.length
    }
  })
  out[out.length - 1] = 0x1A
  return out
}

export function prescriptionShapefile(name: string, product: string, zones: readonly ShapefileZone[], now = new Date()): Uint8Array<ArrayBuffer> {
  if (zones.length === 0)
    throw new RangeError('A shapefile needs at least one zone.')
  const rings = zones.map(zone => outerRing(zone.ring))
  const records = rings.map((ring, i) => {
    const content = 48 + ring.length * 16
    const view = new DataView(new ArrayBuffer(8 + content))
    view.setInt32(0, i + 1)
    view.setInt32(4, content / 2)
    view.setInt32(8, 5, true)
    bounds(ring).forEach((value, b) => view.setFloat64(12 + b * 8, value, true))
    view.setInt32(44, 1, true)
    view.setInt32(48, ring.length, true)
    ring.forEach(([lon, lat], p) => {
      view.setFloat64(56 + p * 16, lon, true)
      view.setFloat64(64 + p * 16, lat, true)
    })
    return new Uint8Array(view.buffer)
  })
  const box = bounds(rings.flat())
  const shapeBytes = 100 + records.reduce((sum, record) => sum + record.length, 0)
  const shapes = new Uint8Array(shapeBytes)
  shapes.set(header(shapeBytes, box))
  const index = new Uint8Array(100 + records.length * 8)
  index.set(header(index.length, box))
  const indexView = new DataView(index.buffer)
  let at = 100
  records.forEach((record, i) => {
    shapes.set(record, at)
    indexView.setInt32(100 + i * 8, at / 2)
    indexView.setInt32(104 + i * 8, (record.length - 8) / 2)
    at += record.length
  })
  const text = (value: string) => new TextEncoder().encode(value)
  return storedZip([
    { name: `${name}.shp`, content: shapes },
    { name: `${name}.shx`, content: index },
    { name: `${name}.dbf`, content: attributes(zones, product, now) },
    { name: `${name}.prj`, content: text(WGS84) },
    { name: `${name}.cpg`, content: text('UTF-8') },
  ], now)
}
