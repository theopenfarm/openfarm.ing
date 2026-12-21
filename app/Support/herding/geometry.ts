/**
 * Plane geometry in the field's own normalised space.
 *
 * Everything on this platform that has a position already uses 0..1 on each
 * axis: `fields.boundary`, `detections.x/y`, the prescription's zones, and the
 * SVG the field map draws from them. Herding reuses it rather than introducing
 * a projection, so a corridor, a mob and a treatment zone can be drawn on one
 * picture without anything being converted.
 *
 * Distances the welfare envelope cares about are in metres, though, because
 * "stay 25 m off the animals" is the rule an actual stockman states and the
 * one a regulator would ask about. `metresPerUnit` is the bridge, and it is
 * carried explicitly on every call rather than kept as a module constant: a
 * 4 ha paddock and a 40 ha hill block have very different scales, and a
 * standoff that silently means something different on each is exactly the bug
 * this feature cannot afford.
 */

import * as dmath from './detmath'

export interface Vec {
  x: number
  y: number
}

/** A closed ring, as `fields.boundary` already stores one. */
export type Ring = [number, number][]

export function vec(x: number, y: number): Vec {
  return { x, y }
}

export function add(a: Vec, b: Vec): Vec {
  return { x: a.x + b.x, y: a.y + b.y }
}

export function sub(a: Vec, b: Vec): Vec {
  return { x: a.x - b.x, y: a.y - b.y }
}

export function scale(a: Vec, k: number): Vec {
  return { x: a.x * k, y: a.y * k }
}

export function dot(a: Vec, b: Vec): number {
  return a.x * b.x + a.y * b.y
}

/** 2D scalar cross product (`a x b`), positive when `b` is counter-clockwise from `a`. */
export function cross(a: Vec, b: Vec): number {
  return a.x * b.y - a.y * b.x
}

export function length(a: Vec): number {
  return Math.sqrt(a.x * a.x + a.y * a.y)
}

export function distance(a: Vec, b: Vec): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

/** Unit vector, or the zero vector when there is no direction to give. */
export function normalise(a: Vec): Vec {
  const len = length(a)
  return len > 1e-9 ? { x: a.x / len, y: a.y / len } : { x: 0, y: 0 }
}

/** Rotate about the origin. Used to steer a mob around a hazard. */
export function rotate(a: Vec, radians: number): Vec {
  const cos = dmath.cos(radians)
  const sin = dmath.sin(radians)
  return { x: a.x * cos - a.y * sin, y: a.x * sin + a.y * cos }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Keep a point inside the unit square, so nothing is drawn off the map. */
export function clampToField(a: Vec): Vec {
  return { x: clamp(a.x, 0, 1), y: clamp(a.y, 0, 1) }
}

export function centroid(points: Vec[]): Vec {
  if (points.length === 0)
    return { x: 0.5, y: 0.5 }

  let x = 0
  let y = 0
  for (const point of points) {
    x += point.x
    y += point.y
  }

  return { x: x / points.length, y: y / points.length }
}

/**
 * Ray casting, counting crossings of the ring's edges.
 *
 * A point exactly on an edge is not worth special-casing: nothing here asks
 * about a boundary to the micrometre, and both answers are defensible.
 */
export function pointInRing(point: Vec, ring: Ring): boolean {
  let inside = false

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!
    const [xj, yj] = ring[j]!

    const straddles = (yi > point.y) !== (yj > point.y)
    if (!straddles)
      continue

    const crossingX = ((xj - xi) * (point.y - yi)) / (yj - yi) + xi
    if (point.x < crossingX)
      inside = !inside
  }

  return inside
}

/** Closest point on line segment AB to `point`. */
export function closestPointOnSegment(point: Vec, a: Vec, b: Vec): Vec {
  const span = sub(b, a)
  const lengthSquared = span.x * span.x + span.y * span.y

  if (lengthSquared < 1e-12)
    return a

  const t = clamp(((point.x - a.x) * span.x + (point.y - a.y) * span.y) / lengthSquared, 0, 1)

  return add(a, scale(span, t))
}

/** Shortest distance from a point to a line segment. */
export function distanceToSegment(point: Vec, a: Vec, b: Vec): number {
  return distance(point, closestPointOnSegment(point, a, b))
}

/** Closest point on a ring's perimeter, its edge distance, and containment. */
export function closestPointOnRing(point: Vec, ring: Ring): { point: Vec, distance: number, inside: boolean } {
  if (ring.length < 2)
    return { point, distance: Number.POSITIVE_INFINITY, inside: false }

  const inside = pointInRing(point, ring)
  let nearest = Number.POSITIVE_INFINITY
  let best = vec(ring[0]![0], ring[0]![1])

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = vec(ring[j]![0], ring[j]![1])
    const b = vec(ring[i]![0], ring[i]![1])
    const candidate = closestPointOnSegment(point, a, b)
    const gap = distance(point, candidate)
    if (gap < nearest) {
      nearest = gap
      best = candidate
    }
  }

  return { point: best, distance: nearest, inside }
}

/**
 * True outward unit normal away from a hazard ring.
 *
 * Pushing away from a ring's centroid breaks on long, thin hazards such as a
 * headland road (for a point near the west end of a northern road, away-from-
 * centroid points mostly west along the road instead of south away from it).
 * Using the closest point on the perimeter always points perpendicularly off
 * the road edge.
 */
export function outwardNormalFromRing(point: Vec, ring: Ring): Vec {
  const hit = closestPointOnRing(point, ring)
  if (!Number.isFinite(hit.distance))
    return vec(0, -1)

  if (hit.inside) {
    // Inside the hazard: push toward the nearest boundary edge to exit fastest.
    const toEdge = normalise(sub(hit.point, point))
    if (toEdge.x !== 0 || toEdge.y !== 0)
      return toEdge
    const fromCenter = normalise(sub(point, ringCentroid(ring)))
    return fromCenter.x !== 0 || fromCenter.y !== 0 ? fromCenter : vec(0, -1)
  }

  const away = normalise(sub(point, hit.point))
  if (away.x !== 0 || away.y !== 0)
    return away

  const fromCenter = normalise(sub(point, ringCentroid(ring)))
  return fromCenter.x !== 0 || fromCenter.y !== 0 ? fromCenter : vec(0, -1)
}

/**
 * Distance to a ring's nearest edge. Zero inside it.
 *
 * Zero inside rather than a negative depth because every caller is asking the
 * same question - how much clearance is left - and inside a hazard the honest
 * answer is none.
 */
export function distanceToRing(point: Vec, ring: Ring): number {
  if (ring.length < 2)
    return Number.POSITIVE_INFINITY

  if (pointInRing(point, ring))
    return 0

  let nearest = Number.POSITIVE_INFINITY
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = vec(ring[j]![0], ring[j]![1])
    const b = vec(ring[i]![0], ring[i]![1])
    nearest = Math.min(nearest, distanceToSegment(point, a, b))
  }

  return nearest
}

/** Clearance to the nearest of several hazards. */
export function distanceToNearestRing(point: Vec, rings: Ring[]): number {
  let nearest = Number.POSITIVE_INFINITY
  for (const ring of rings)
    nearest = Math.min(nearest, distanceToRing(point, ring))

  return nearest
}

export function segmentsIntersect(a: Vec, b: Vec, c: Vec, d: Vec): boolean {
  const orient = (p: Vec, q: Vec, r: Vec): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const onSegment = (p: Vec, q: Vec, r: Vec): boolean =>
    q.x >= Math.min(p.x, r.x) - 1e-12 && q.x <= Math.max(p.x, r.x) + 1e-12
    && q.y >= Math.min(p.y, r.y) - 1e-12 && q.y <= Math.max(p.y, r.y) + 1e-12

  const d1 = orient(a, b, c)
  const d2 = orient(a, b, d)
  const d3 = orient(c, d, a)
  const d4 = orient(c, d, b)

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
    return true
  if (Math.abs(d1) < 1e-12 && onSegment(a, c, b))
    return true
  if (Math.abs(d2) < 1e-12 && onSegment(a, d, b))
    return true
  if (Math.abs(d3) < 1e-12 && onSegment(c, a, d))
    return true
  if (Math.abs(d4) < 1e-12 && onSegment(c, b, d))
    return true
  return false
}

/** Shortest distance from line segment AB to a closed ring. Zero if intersecting or inside. */
export function segmentDistanceToRing(a: Vec, b: Vec, ring: Ring): number {
  if (ring.length < 2)
    return Number.POSITIVE_INFINITY
  if (pointInRing(a, ring) || pointInRing(b, ring))
    return 0

  let nearest = Math.min(distanceToRing(a, ring), distanceToRing(b, ring))
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const p = vec(ring[j]![0], ring[j]![1])
    const q = vec(ring[i]![0], ring[i]![1])
    if (segmentsIntersect(a, b, p, q))
      return 0
    nearest = Math.min(
      nearest,
      distanceToSegment(p, a, b),
      distanceToSegment(q, a, b),
    )
  }
  return nearest
}

/**
 * Closest point on a block's fence perimeter, excluding the gate opening.
 *
 * Used both by the simulator (so animals cannot walk straight through an
 * internal paddock fence) and by the pilot controller (so it avoids pinning a
 * mob into a fence corner away from the gate).
 */
export function closestFencePoint(
  point: Vec,
  ring: Ring,
  gate?: Vec,
  gateHalfWidth = 0,
): { point: Vec, distance: number } {
  if (ring.length < 2)
    return { point, distance: Number.POSITIVE_INFINITY }

  let nearest = Number.POSITIVE_INFINITY
  let best = vec(ring[0]![0], ring[0]![1])

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = vec(ring[j]![0], ring[j]![1])
    const b = vec(ring[i]![0], ring[i]![1])
    const candidate = closestPointOnSegment(point, a, b)

    // Ignore perimeter points that fall inside the open gate mouth.
    if (gate && gateHalfWidth > 0 && distance(candidate, gate) <= gateHalfWidth)
      continue

    const gap = distance(point, candidate)
    if (gap < nearest) {
      nearest = gap
      best = candidate
    }
  }

  return { point: best, distance: nearest }
}

/**
 * Keep a point inside a ring (with an optional inward margin).
 * If already inside, returns it unchanged; otherwise projects toward the
 * ring's interior from the nearest edge point.
 */
export function projectInsideRing(point: Vec, ring: Ring, margin = 0): Vec {
  if (ring.length < 3)
    return clampToField(point)

  if (pointInRing(point, ring))
    return clampToField(point)

  const hit = closestPointOnRing(point, ring)
  const inward = normalise(sub(ringCentroid(ring), hit.point))
  const nudged = add(hit.point, scale(inward, Math.max(margin, 0.005)))
  return clampToField(pointInRing(nudged, ring) ? nudged : ringCentroid(ring))
}

/**
 * Ground position of the aircraft's shadow in normalised field space.
 *
 * `sunAzimuthRad` is the compass bearing the sun sits at (0 = North/-y,
 * PI/2 = East/+x); the shadow falls on the opposite bearing. `sunElevationRad`
 * is height above the horizon; very low sun casts long shadows.
 */
export function groundShadowPosition(
  drone: Vec,
  altitudeM: number,
  sunAzimuthRad: number,
  sunElevationRad: number,
  metresPerUnit: number,
): Vec {
  const safeElevation = clamp(sunElevationRad, 0.14, Math.PI / 2 - 0.01)
  const shadowLengthM = Math.min(altitudeM / dmath.tan(safeElevation), 220)
  const shadowDir = vec(-dmath.sin(sunAzimuthRad), dmath.cos(sunAzimuthRad))
  return add(drone, scale(shadowDir, shadowLengthM / Math.max(metresPerUnit, 1)))
}

export function ringCentroid(ring: Ring): Vec {
  return centroid(ring.map(([x, y]) => vec(x, y)))
}

/**
 * The mob's diameter: the widest gap between any two animals.
 *
 * O(n squared), which is fine at the scale this runs at - a mob is at most a
 * few hundred head and the sim steps a few thousand times - and it is the
 * measure that actually detects a split. A standard deviation would not: a mob
 * that has broken cleanly into two tight halves has a modest spread and an
 * obvious gap.
 */
export function spread(points: Vec[]): number {
  let widest = 0
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++)
      widest = Math.max(widest, distance(points[i]!, points[j]!))
  }

  return widest
}

/**
 * Deterministic 2D uniform spatial hash grid for O(N) neighbour queries on
 * large commercial herds (300 to 1,000+ head).
 *
 * Uses a flat power-of-2 open-addressed `Int32Array` hash table plus an
 * intrusive linked list built in reverse so construction and `forEachNearby`
 * allocate zero JS Maps or per-cell arrays. A query visits the nine cells in a
 * fixed order, and each cell's indices in ascending order, so results are
 * deterministic.
 */
export class SpatialGrid {
  private readonly invCellSize: number
  private readonly mask: number
  /** 32 minus the table's bit width: a slot is the top bits of the key's Fibonacci product. */
  private readonly shift: number
  private readonly keys: Int32Array
  private readonly heads: Int32Array
  private readonly next: Int32Array

  constructor(points: readonly Vec[], cellSize: number) {
    this.invCellSize = 1 / Math.max(cellSize, 1e-4)
    const n = points.length
    let cap = 64
    const target = Math.max(64, n * 4)
    while (cap < target)
      cap <<= 1
    const mask = cap - 1
    // cap is a power of two, so this is 32 - log2(cap) in exact integer arithmetic.
    const shift = 1 + Math.clz32(cap)
    const keys = new Int32Array(cap)
    keys.fill(-1)
    const heads = new Int32Array(cap)
    heads.fill(-1)
    const next = new Int32Array(n)
    const inv = this.invCellSize

    for (let i = n - 1; i >= 0; i--) {
      const p = points[i]!
      const cx = (Math.floor(p.x * inv) + 16384) & 0x7FFF
      const cy = (Math.floor(p.y * inv) + 16384) & 0x7FFF
      const key = (cx << 15) | cy
      // Math.imul keeps the exact 32-bit product (a float multiply rounds away the low bits) and the
      // top bits mix both coordinates; the low bits alone would depend on cy only.
      let slot = Math.imul(key, 0x9E3779B1) >>> shift
      while (keys[slot] !== -1 && keys[slot] !== key)
        slot = (slot + 1) & mask
      keys[slot] = key
      next[i] = heads[slot]!
      heads[slot] = i
    }

    this.mask = mask
    this.shift = shift
    this.keys = keys
    this.heads = heads
    this.next = next
  }

  /** Invoke `fn` for every point index in the 3x3 cell neighbourhood around `point` with zero allocations. */
  forEachNearby(point: Vec, fn: (index: number) => void): void {
    const cx0 = Math.floor(point.x * this.invCellSize) + 16384
    const cy0 = Math.floor(point.y * this.invCellSize) + 16384
    const mask = this.mask
    const keys = this.keys
    const heads = this.heads
    const next = this.next

    for (let dx = -1; dx <= 1; dx++) {
      const cxShift = ((cx0 + dx) & 0x7FFF) << 15
      for (let dy = -1; dy <= 1; dy++) {
        const key = cxShift | ((cy0 + dy) & 0x7FFF)
        let slot = Math.imul(key, 0x9E3779B1) >>> this.shift
        while (true) {
          const k = keys[slot]!
          if (k === -1)
            break
          if (k === key) {
            let idx = heads[slot]!
            while (idx !== -1) {
              fn(idx)
              idx = next[idx]!
            }
            break
          }
          slot = (slot + 1) & mask
        }
      }
    }
  }

  /** Return all point indices in the 3x3 cell neighbourhood around `point`. */
  queryIndices(point: Vec): number[] {
    const result: number[] = []
    this.forEachNearby(point, idx => result.push(idx))
    return result
  }
}

/**
 * Split the mob into groups of animals within `reach` of one another.
 *
 * Uses `SpatialGrid` for O(N) single-link clustering so 500-head mobs cluster
 * in sub-millisecond time with identical deterministic results.
 */
export function groups(points: Vec[], reach: number): Vec[][] {
  if (points.length === 0)
    return []

  const grid = new SpatialGrid(points, Math.max(reach, 1e-4))
  const visited = new Uint8Array(points.length)
  const reachSq = reach * reach
  const found: Vec[][] = []

  for (let seed = 0; seed < points.length; seed++) {
    if (visited[seed])
      continue

    visited[seed] = 1
    const group: Vec[] = [points[seed]!]
    const queue: number[] = [seed]

    while (queue.length > 0) {
      const current = queue.pop() as number
      const curPos = points[current]!
      const cx = curPos.x
      const cy = curPos.y
      grid.forEachNearby(curPos, (index) => {
        if (visited[index])
          return
        const p = points[index]!
        const dx = cx - p.x
        const dy = cy - p.y
        if (dx * dx + dy * dy > reachSq)
          return

        visited[index] = 1
        queue.push(index)
        group.push(p)
      })
    }

    found.push(group)
  }

  return found
}

/**
 * Deterministic PRNG (mulberry32). Same seed, same run, every time.
 *
 * The same generator `app/Support/content/demo-field.ts` uses, and for the
 * same reason: a playground that produced a different answer on every load
 * could not be asserted on in a test, and a herding controller that cannot be
 * regression tested has no business anywhere near livestock.
 */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
