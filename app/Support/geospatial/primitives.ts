/**
 * Plane geometry on longitude and latitude (or any two axes), shared by
 * everything that asks whether shapes touch. Good over a field or an airspace
 * zone, not across the antimeridian.
 */

export type LonLat = [number, number]

/** Even-odd rule. A point exactly on an edge may count as either side. */
export function pointInRing(point: LonLat, ring: readonly LonLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!
    const [xj, yj] = ring[j]!
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi)
      inside = !inside
  }
  return inside
}

function orientation(a: LonLat, b: LonLat, c: LonLat): number {
  return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
}

function onSegment(a: LonLat, b: LonLat, p: LonLat): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
}

/** Whether two segments share a point; touching counts. */
export function segmentsCross(a: LonLat, b: LonLat, c: LonLat, d: LonLat): boolean {
  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)
  if (o1 !== o2 && o3 !== o4)
    return true
  return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) || (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b))
}

/** The segments of a path; a closed ring also joins its last point to its first. */
export function segmentsOf(points: readonly LonLat[], closed: boolean): Array<[LonLat, LonLat]> {
  if (points.length === 1)
    return [[points[0]!, points[0]!]]
  const segments: Array<[LonLat, LonLat]> = []
  for (let i = 0; i + 1 < points.length; i++)
    segments.push([points[i]!, points[i + 1]!])
  if (closed && points.length >= 3)
    segments.push([points[points.length - 1]!, points[0]!])
  return segments
}

/** The part of a ring inside an upright box (Sutherland-Hodgman); empty when there is none. */
export function clipRing(ring: readonly LonLat[], [west, south, east, north]: [number, number, number, number]): LonLat[] {
  const edges: Array<[axis: 0 | 1, limit: number, keepAbove: boolean]> = [[0, west, true], [0, east, false], [1, south, true], [1, north, false]]
  let points = [...ring]
  for (const [axis, limit, keepAbove] of edges) {
    const kept: LonLat[] = []
    const within = (p: LonLat) => keepAbove ? p[axis] >= limit : p[axis] <= limit
    for (const [i, p] of points.entries()) {
      const q = points[(i + 1) % points.length]!
      if (within(p))
        kept.push(p)
      if (within(p) !== within(q)) {
        const t = (limit - p[axis]) / (q[axis] - p[axis])
        const cut: LonLat = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]
        cut[axis] = limit
        kept.push(cut)
      }
    }
    points = kept
  }
  const corners = points.filter((p, i) => i === 0 || p[0] !== points[i - 1]![0] || p[1] !== points[i - 1]![1])
  const twiceArea = corners.reduce((sum, p, i) => {
    const q = corners[(i + 1) % corners.length]!
    return sum + p[0] * q[1] - q[0] * p[1]
  }, 0)
  return corners.length >= 3 && Math.abs(twiceArea) > 1e-12 ? corners : []
}
