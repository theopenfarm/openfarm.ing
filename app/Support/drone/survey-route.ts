import type { LonLat } from '../geospatial/parcel-import'
import { EARTH_MEAN_RADIUS_M, greatCircleMeters } from '../geospatial/great-circle'

/**
 * The lines a drone flies to photograph a whole field.
 *
 * Parallel lines along the field's longest side, so it turns as rarely as
 * possible, clipped to the surveyed outline with its holes left out. A field
 * with a bay or a hole falls into blocks that are each finished before the
 * next, so the drone does not cross the gap on every line.
 */

export interface SurveySpec {
  altitudeM: number
  lineSpacingM: number
  speedMs: number
}

export interface SurveyRoute extends SurveySpec {
  /** Photographed lines in flying order, each `[[lon, lat], [lon, lat]]`. The drone flies straight from one to the next. */
  lines: Array<[LonLat, LonLat]>
  distanceM: number
  estimatedMinutes: number
}

type Point = [number, number]
interface Segment { from: number, to: number, y: number }

const RAD = Math.PI / 180
/** Slowing down, turning and speeding up again at the end of a line. */
const TURN_SECONDS = 4
const TAKE_OFF_AND_LANDING_SECONDS = 120

/** Where a horizontal line at `y` runs inside the outline and outside its holes. */
function inside(rings: readonly Point[][], y: number): Segment[] {
  const crossings: number[] = []
  for (const ring of rings) {
    for (const [i, p] of ring.entries()) {
      const q = ring[(i + 1) % ring.length]!
      if ((p[1] > y) !== (q[1] > y))
        crossings.push(p[0] + (y - p[1]) * (q[0] - p[0]) / (q[1] - p[1]))
    }
  }
  crossings.sort((a, b) => a - b)
  const segments: Segment[] = []
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    if (crossings[i + 1]! - crossings[i]! >= 1)
      segments.push({ from: crossings[i]!, to: crossings[i + 1]!, y })
  }
  return segments
}

/** Group the lines into blocks that can be flown back and forth without leaving the field. */
function blocksOf(rows: readonly Segment[][]): Segment[][] {
  const blocks: Segment[][] = []
  let open: Array<{ block: Segment[], last: Segment }> = []
  const touches = (a: Segment, b: Segment) => a.from < b.to && b.from < a.to
  for (const row of rows) {
    open = row.map((segment) => {
      const above = open.filter(item => touches(item.last, segment))
      const only = above.length === 1 && row.filter(other => touches(above[0]!.last, other)).length === 1 ? above[0]! : null
      const block = only?.block ?? []
      if (!only)
        blocks.push(block)
      block.push(segment)
      return { block, last: segment }
    })
  }
  return blocks
}

const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** One way through a block: from its first or last line, starting left or right. */
function flyBlock(block: readonly Segment[], fromEnd: boolean, fromRight: boolean): Array<[Point, Point]> {
  return (fromEnd ? [...block].reverse() : block).map((segment, i): [Point, Point] => {
    const left: Point = [segment.from, segment.y]
    const right: Point = [segment.to, segment.y]
    return (i % 2 === 0) === fromRight ? [right, left] : [left, right]
  })
}

/** Plan the lines over a field from where the drone stands. Null when the outline encloses nothing to fly over. */
export function planSurveyRoute(outline: { ring: readonly LonLat[], holes?: readonly (readonly LonLat[])[] }, start: LonLat, spec: SurveySpec): SurveyRoute | null {
  const origin = outline.ring[0]
  if (!origin || outline.ring.length < 3)
    return null
  const east = EARTH_MEAN_RADIUS_M * RAD * Math.cos(origin[1] * RAD)
  const north = EARTH_MEAN_RADIUS_M * RAD
  const metres = ([lon, lat]: LonLat): Point => [(lon - origin[0]) * east, (lat - origin[1]) * north]

  const ring = outline.ring.map(metres)
  let longest = 0
  let angle = 0
  for (const [i, p] of ring.entries()) {
    const q = ring[(i + 1) % ring.length]!
    if (apart(p, q) > longest) {
      longest = apart(p, q)
      angle = Math.atan2(q[1] - p[1], q[0] - p[0])
    }
  }
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  const turned = ([x, y]: Point): Point => [x * cos + y * sin, y * cos - x * sin]
  const back = ([x, y]: Point): LonLat => {
    const [px, py] = [x * cos - y * sin, x * sin + y * cos]
    return [Number((origin[0] + px / east).toFixed(7)), Number((origin[1] + py / north).toFixed(7))]
  }

  const rings = [ring, ...(outline.holes ?? []).map(hole => hole.map(metres))].map(points => points.map(turned))
  const ys = rings[0]!.map(point => point[1])
  const [low, high] = [Math.min(...ys), Math.max(...ys)]
  const count = Math.max(1, Math.ceil((high - low) / spec.lineSpacingM))
  const rows = Array.from({ length: count }, (_, i) => inside(rings, low + (high - low) * (i + 0.5) / count))

  let left = blocksOf(rows)
  let at = turned(metres(start))
  let distanceM = 0
  const flown: Array<[Point, Point]> = []
  while (left.length > 0) {
    // Always the nearest corner of what is left, seen from where the drone is.
    const options = left.flatMap(block => [[false, false], [false, true], [true, false], [true, true]]
      .map(([fromEnd, fromRight]) => ({ block, lines: flyBlock(block, fromEnd!, fromRight!) })))
    const next = options.reduce((best, option) => apart(at, option.lines[0]![0]) < apart(at, best.lines[0]![0]) ? option : best)
    for (const line of next.lines) {
      distanceM += apart(at, line[0]) + apart(line[0], line[1])
      at = line[1]
      flown.push(line)
    }
    left = left.filter(block => block !== next.block)
  }
  if (flown.length === 0)
    return null
  distanceM += apart(at, turned(metres(start)))
  return {
    ...spec,
    lines: flown.map(([from, to]) => [back(from), back(to)]),
    distanceM: Math.round(distanceM),
    estimatedMinutes: Math.ceil((distanceM / spec.speedMs + flown.length * TURN_SECONDS + TAKE_OFF_AND_LANDING_SECONDS) / 60),
  }
}

/** How far the farthest corner of a field is from where the drone stands. */
export function farthestCornerM(ring: readonly LonLat[], [lon, lat]: LonLat): number {
  return Math.max(...ring.map(corner => greatCircleMeters(lat, lon, corner[1], corner[0])))
}
