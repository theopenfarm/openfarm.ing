import type { LonLat } from './parcel-import'
import { fromFieldSpace } from './parcel-import'

function parsed(raw: unknown): unknown {
  return typeof raw === 'string' ? JSON.parse(raw) : raw
}

/**
 * The places a field's aircraft keep out of, as rings of longitude and
 * latitude. They are stored on the field's own map (0 to 1), next to its
 * surveyed outline.
 *
 * Null when any of them cannot be read or placed. A no-fly area nobody can
 * place is not one that can be left out, so the caller holds the aircraft.
 */
export function groundExclusions(field: { exclusions?: unknown, world_geometry?: unknown }): LonLat[][] | null {
  try {
    const items = field.exclusions === null || field.exclusions === undefined || field.exclusions === '' ? [] : parsed(field.exclusions)
    if (!Array.isArray(items))
      return null
    if (items.length === 0)
      return []
    const bbox = (parsed(field.world_geometry) as { bbox?: unknown } | null)?.bbox
    if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite))
      return null
    const rings = items.map((item) => {
      const ring = Array.isArray(item) ? item : item?.ring
      const readable = Array.isArray(ring) && ring.length >= 3
        && ring.every(point => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]))
      return readable ? ring.map(([x, y]: LonLat) => fromFieldSpace([x, y], bbox as [number, number, number, number])) : null
    })
    return rings.includes(null) ? null : rings as LonLat[][]
  }
  catch {
    return null
  }
}
