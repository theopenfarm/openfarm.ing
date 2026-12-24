import type { LonLat } from '../geospatial/parcel-import'
import type { GroundBox } from './sources'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { surveyOf } from '../geospatial/field-gates'
import { METRES_PER_DEGREE } from '../geospatial/great-circle'
import { parcelRepresentativePoint } from '../geospatial/parcel-import'
import { PHOTO_HEIGHT, PHOTO_WIDTH } from './sources'

/** Where a holding's fields lie, and which rectangles of ground show them all from above. */

/** Fields further apart than this are photographed separately, or none would be recognisable. */
const MAX_PART_M = 3_000
/** Room around the fields: enough to recognise the road and the woods next to them. */
const MIN_MARGIN_M = 60
const MARGIN_SHARE = 0.1
/** A small paddock still shows its surroundings. */
const MIN_WIDTH_M = 400

type Row = Record<string, any>

export interface GroundField {
  id: number
  name: string
  crop: string
  hectares: number
  /** The surveyed outline; null when only a position is known. */
  ring: LonLat[] | null
  holes: LonLat[][]
  /** Where its label goes. */
  at: LonLat
  bbox: GroundBox
  /** The rectangle its own map stands for: gates, no-fly areas and findings are placed in it. */
  space: GroundBox
  row: Row
}

export interface GroundPart { key: string, box: GroundBox, fields: GroundField[] }

const across = (lat: number) => METRES_PER_DEGREE * Math.cos(lat * Math.PI / 180)

export function holesOf(row: Row | undefined): LonLat[][] {
  try {
    const world = typeof row?.world_geometry === 'string' ? JSON.parse(row.world_geometry) : row?.world_geometry
    return Array.isArray(world?.holes) ? world.holes : []
  }
  catch {
    log.warn(`[aerial] the outline of field ${Number(row?.id)} could not be read`)
    return []
  }
}

/** A field as a place on the ground, or null when nothing says where it is. */
export function groundField(row: Row): GroundField | null {
  const survey = surveyOf(row)
  const about = { id: Number(row.id), name: String(row.name ?? ''), crop: String(row.crop ?? ''), hectares: Number(row.hectares ?? 0), row }
  if (survey) {
    const holes = holesOf(row)
    const [lons, lats] = [survey.ring.map(place => place[0]), survey.ring.map(place => place[1])]
    return { ...about, ring: survey.ring, holes, at: parcelRepresentativePoint(survey.ring, holes), bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], space: survey.bbox }
  }
  const [lat, lon] = [Number(row.latitude), Number(row.longitude)]
  if (row.latitude == null || row.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 80 || (lat === 0 && lon === 0))
    return null
  // About the ground the field takes up around the position somebody entered.
  const half = Math.min(1_000, Math.max(100, Math.sqrt(Math.max(0, about.hectares) * 10_000) * 0.7))
  const bbox: GroundBox = [lon - half / across(lat), lat - half / METRES_PER_DEGREE, lon + half / across(lat), lat + half / METRES_PER_DEGREE]
  return { ...about, ring: null, holes: [], at: [lon, lat], bbox, space: bbox }
}

const joined = (a: GroundBox, b: GroundBox): GroundBox => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const extent = ([west, south, east, north]: GroundBox) => ({ width: (east - west) * across((south + north) / 2), height: (north - south) * METRES_PER_DEGREE })

/** The rectangle to photograph: everything with room around it, in the photo's own shape. */
export function photoBox(box: GroundBox): GroundBox {
  const { width, height } = extent(box)
  const margin = Math.max(MIN_MARGIN_M, MARGIN_SHARE * Math.max(width, height))
  const shape = PHOTO_WIDTH / PHOTO_HEIGHT
  const wide = Math.max(width + 2 * margin, (height + 2 * margin) * shape, MIN_WIDTH_M)
  const [lon, lat] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
  const [halfLon, halfLat] = [wide / 2 / across(lat), wide / shape / 2 / METRES_PER_DEGREE]
  return [lon - halfLon, lat - halfLat, lon + halfLon, lat + halfLat].map(value => Number(value.toFixed(5))) as GroundBox
}

/** Group fields that fit into one photo. The same fields always give the same groups. */
export function groundParts(fields: readonly GroundField[]): GroundPart[] {
  const groups: Array<{ box: GroundBox, fields: GroundField[] }> = []
  for (const field of [...fields].sort((a, b) => a.id - b.id)) {
    const home = groups.find((group) => {
      const { width, height } = extent(joined(group.box, field.bbox))
      return Math.max(width, height) <= MAX_PART_M
    })
    if (home) {
      home.box = joined(home.box, field.bbox)
      home.fields.push(field)
    }
    else {
      groups.push({ box: field.bbox, fields: [field] })
    }
  }
  return groups.map((group) => {
    const box = photoBox(group.box)
    return { key: box.join(','), box, fields: group.fields }
  })
}

/** Every field in use of a holding that has a place, grouped by photo. */
export async function groundOf(farmId: number): Promise<GroundPart[]> {
  const rows = await db.selectFrom('fields').selectAll().where('farm_id', '=', farmId).where('status', '!=', 'archived').orderBy('id', 'asc').execute() as Row[]
  return groundParts(rows.flatMap(row => groundField(row) ?? []))
}

/** Read a stored `part` back into its rectangle. */
export function boxOf(key: unknown): GroundBox | null {
  const box = String(key ?? '').split(',').map(Number)
  return box.length === 4 && box.every(Number.isFinite) && box[0]! < box[2]! && box[1]! < box[3]! ? box as GroundBox : null
}
