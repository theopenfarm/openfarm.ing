import type { LonLat } from '../geospatial/parcel-import'
import { EARTH_MEAN_RADIUS_M, greatCircleMeters } from '../geospatial/great-circle'

/**
 * The lines a drone flies to photograph a whole field.
 *
 * Parallel lines along the field's longest side, so it turns as rarely as
 * possible, clipped to the surveyed outline with its holes left out. A field
 * with a bay or a hole falls into blocks that are each finished before the
 * next, so the drone does not cross the gap on every line. On its way between
 * blocks, and from and to where it stands, it goes around the holes too: they
 * are the places it keeps out of, not just places without a crop.
 */

export interface SurveySpec {
  altitudeM: number
  lineSpacingM: number
  speedMs: number
}

export interface SurveyRoute extends SurveySpec {
  /** Photographed lines in flying order, each `[[lon, lat], [lon, lat]]`. The drone flies straight from one to the next, unless `detours` says otherwise. */
  lines: Array<[LonLat, LonLat]>
  /** Where straight is not clear: the points to pass before starting line `beforeLine`. One past the last line is the way home. */
  detours: Array<{ beforeLine: number, via: LonLat[] }>
  distanceM: number
  estimatedMinutes: number
}

type Point = [number, number]
interface Segment { from: number, to: number, y: number }

const RAD = Math.PI / 180
/** Slowing down, turning and speeding up again at the end of a line. */
const TURN_SECONDS = 4
const TAKE_OFF_AND_LANDING_SECONDS = 120

/** How far around a no-fly area it stays when it has to fly past one. */
const PASSING_DISTANCE_M = 8
/** Touching the edge of an area, where a line along it ends, is not flying into it. */
const TOUCH_M = 0.5
/** An area drawn with more corners than this is passed by way of some of them. */
const MAX_CORNERS = 48

/** Where a horizontal line at `y` runs inside one ring, as pairs from left to right. */
function spans(ring: readonly Point[], y: number): Array<[number, number]> {
  const crossings: number[] = []
  for (const [i, p] of ring.entries()) {
    const q = ring[(i + 1) % ring.length]!
    if ((p[1] > y) !== (q[1] > y))
      crossings.push(p[0] + (y - p[1]) * (q[0] - p[0]) / (q[1] - p[1]))
  }
  crossings.sort((a, b) => a - b)
  return Array.from({ length: crossings.length >> 1 }, (_, i) => [crossings[i * 2]!, crossings[i * 2 + 1]!])
}

/** Where a horizontal line at `y` runs inside the outline and outside every hole. Holes may overlap, or be given twice. */
function inside(outline: readonly Point[], holes: readonly (readonly Point[])[], y: number): Segment[] {
  let open = spans(outline, y)
  for (const hole of holes) {
    for (const [from, to] of spans(hole, y))
      open = open.flatMap(([a, b]): Array<[number, number]> => to <= a || from >= b ? [[a, b]] : [[a, Math.min(b, from)], [Math.max(a, to), b]])
  }
  return open.filter(([from, to]) => to - from >= 1).map(([from, to]) => ({ from, to, y }))
}

/** How many metres of the straight line from `a` to `b` lie inside a ring. */
function metresInside(a: Point, b: Point, ring: readonly Point[]): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const length = Math.hypot(dx, dy)
  if (length === 0)
    return 0
  // Seen along the line, it runs inside between every second crossing.
  const along = ring.map(([x, y]): Point => [((x - a[0]) * dx + (y - a[1]) * dy) / length, ((y - a[1]) * dx - (x - a[0]) * dy) / length])
  // A hair off the line, so a corner exactly on it does not count twice.
  return spans(along, 1e-7).reduce((sum, [from, to]) => sum + Math.max(0, Math.min(length, to) - Math.max(0, from)), 0)
}

/** The corners of an area moved outwards, as places to fly past it by. */
function passingPoints(ring: readonly Point[]): Point[] {
  const sorted = [...ring].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (points: readonly Point[]) => {
    const kept: Point[] = []
    for (const p of points) {
      while (kept.length >= 2) {
        const [o, a] = [kept.at(-2)!, kept.at(-1)!]
        if ((a[0] - o[0]) * (p[1] - o[1]) - (a[1] - o[1]) * (p[0] - o[0]) > 0)
          break
        kept.pop()
      }
      kept.push(p)
    }
    return kept.slice(0, -1)
  }
  const hull = [...half(sorted), ...half(sorted.toReversed())]
  const step = Math.ceil(hull.length / MAX_CORNERS)
  return hull.filter((_, i) => i % step === 0).flatMap((p, i, corners) => {
    const [before, after] = [corners.at(i - 1)!, corners[(i + 1) % corners.length]!]
    // Two points per corner, each square to one of its edges, keep the distance along the whole edge.
    return [[before, p], [p, after]].flatMap(([from, to]): Point[] => {
      const edge = apart(from!, to!)
      return edge === 0 ? [] : [[p[0] + (to![1] - from![1]) / edge * PASSING_DISTANCE_M, p[1] - (to![0] - from![0]) / edge * PASSING_DISTANCE_M]]
    })
  })
}

/**
 * The points to fly by between two places so that no leg enters an area.
 * Empty when straight is clear, null when there is no way around.
 */
function wayAround(from: Point, to: Point, areas: readonly (readonly Point[])[]): Point[] | null {
  const enters = (a: Point, b: Point) => areas.filter(area => metresInside(a, b, area) > TOUCH_M)
  const facing = new Set(enters(from, to))
  if (facing.size === 0)
    return []
  // Only the areas in the way are looked at, and those the way around runs into in turn.
  for (;;) {
    const nodes = [from, to, ...[...facing].flatMap(passingPoints)]
    const distance = nodes.map((_, i) => i === 0 ? 0 : Number.POSITIVE_INFINITY)
    const previous = nodes.map(() => -1)
    const open = new Set(nodes.keys())
    while (open.size > 0) {
      const here = [...open].reduce((best, i) => distance[i]! < distance[best]! ? i : best)
      open.delete(here)
      if (here === 1 || distance[here] === Number.POSITIVE_INFINITY)
        break
      for (const i of open) {
        const reached = distance[here]! + apart(nodes[here]!, nodes[i]!)
        if (reached < distance[i]! && ![...facing].some(area => metresInside(nodes[here]!, nodes[i]!, area) > TOUCH_M)) {
          distance[i] = reached
          previous[i] = here
        }
      }
    }
    if (distance[1] === Number.POSITIVE_INFINITY)
      return null
    const way = [1]
    while (way[0] !== 0)
      way.unshift(previous[way[0]!]!)
    const met = way.slice(1).flatMap((node, i) => enters(nodes[way[i]!]!, nodes[node]!)).filter(area => !facing.has(area))
    if (met.length === 0)
      return way.slice(1, -1).map(i => nodes[i]!)
    for (const area of met)
      facing.add(area)
  }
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

type Outline = { ring: readonly LonLat[], holes?: readonly (readonly LonLat[])[] }

/** Metres east and north of the outline's first corner, and back. */
function groundOf(origin: LonLat) {
  const east = EARTH_MEAN_RADIUS_M * RAD * Math.cos(origin[1] * RAD)
  const north = EARTH_MEAN_RADIUS_M * RAD
  return {
    metres: ([lon, lat]: LonLat): Point => [(lon - origin[0]) * east, (lat - origin[1]) * north],
    place: ([x, y]: Point): LonLat => [Number((origin[0] + x / east).toFixed(7)), Number((origin[1] + y / north).toFixed(7))],
  }
}

/**
 * The way from where the drone stands over these lines and back: around every
 * hole, with its length and how long it takes. Null when a hole cannot be
 * passed, such as one it stands in.
 */
export function routeOver(lines: Array<[LonLat, LonLat]>, outline: Outline, start: LonLat, spec: SurveySpec): SurveyRoute | null {
  const { metres, place } = groundOf(outline.ring[0]!)
  const areas = (outline.holes ?? []).map(hole => hole.map(metres))
  const home = metres(start)
  const detours: SurveyRoute['detours'] = []
  let at = home
  let distanceM = 0
  for (const [i, line] of [...lines, null].entries()) {
    const next = line ? metres(line[0]) : home
    const via = wayAround(at, next, areas)
    if (!via)
      return null
    if (via.length > 0)
      detours.push({ beforeLine: i, via: via.map(place) })
    for (const point of [...via, next]) {
      distanceM += apart(at, point)
      at = point
    }
    if (line) {
      const end = metres(line[1])
      distanceM += apart(at, end)
      at = end
    }
  }
  return {
    ...spec,
    lines,
    detours,
    distanceM: Math.round(distanceM),
    estimatedMinutes: Math.ceil((distanceM / spec.speedMs + (lines.length + detours.length) * TURN_SECONDS + TAKE_OFF_AND_LANDING_SECONDS) / 60),
  }
}

/** Plan the lines over a field from where the drone stands. Null when the outline encloses nothing to fly over, or a hole bars the way. */
export function planSurveyRoute(outline: Outline, start: LonLat, spec: SurveySpec): SurveyRoute | null {
  const origin = outline.ring[0]
  if (!origin || outline.ring.length < 3)
    return null
  const { metres, place } = groundOf(origin)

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
  const back = ([x, y]: Point): LonLat => place([x * cos - y * sin, x * sin + y * cos])

  const field = ring.map(turned)
  const holes = (outline.holes ?? []).map(hole => hole.map(point => turned(metres(point))))
  const ys = field.map(point => point[1])
  const [low, high] = [Math.min(...ys), Math.max(...ys)]
  const count = Math.max(1, Math.ceil((high - low) / spec.lineSpacingM))
  const rows = Array.from({ length: count }, (_, i) => inside(field, holes, low + (high - low) * (i + 0.5) / count))

  let left = blocksOf(rows)
  let at = turned(metres(start))
  const flown: Array<[Point, Point]> = []
  while (left.length > 0) {
    // Always the nearest corner of what is left, seen from where the drone is.
    const options = left.flatMap(block => [[false, false], [false, true], [true, false], [true, true]]
      .map(([fromEnd, fromRight]) => ({ block, lines: flyBlock(block, fromEnd!, fromRight!) })))
    const next = options.reduce((best, option) => apart(at, option.lines[0]![0]) < apart(at, best.lines[0]![0]) ? option : best)
    flown.push(...next.lines)
    at = next.lines.at(-1)![1]
    left = left.filter(block => block !== next.block)
  }
  if (flown.length === 0)
    return null
  return routeOver(flown.map(([from, to]) => [back(from), back(to)]), outline, start, spec)
}

/** Every place on a route in order, from take-off to landing. */
export function placesOn(route: SurveyRoute, start: LonLat): LonLat[] {
  const via = (beforeLine: number) => route.detours.find(detour => detour.beforeLine === beforeLine)?.via ?? []
  return [start, ...route.lines.flatMap((line, i) => [...via(i), ...line]), ...via(route.lines.length), start]
}

/** How far the farthest corner of a field is from where the drone stands. */
export function farthestCornerM(ring: readonly LonLat[], [lon, lat]: LonLat): number {
  return Math.max(...ring.map(corner => greatCircleMeters(lat, lon, corner[1], corner[0])))
}
