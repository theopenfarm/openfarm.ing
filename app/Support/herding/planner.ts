/**
 * Plan the route a mob is walked along.
 *
 * The corridor is the shape of the whole move: where the mob is gathered, the
 * gate it funnels through, and the line it walks on the far side. It is
 * computed once, before anybody authorises anything, because a farmer looking
 * at a proposed move needs to see the line it will take past the road before
 * they say yes, not afterwards.
 *
 * Key properties:
 *  - Anchored on the actual gate opening (never nudging the gate itself).
 *  - Pushes waypoints along the true outward normal of the nearest hazard edge
 *    (not the hazard centroid, which fails on long headland roads).
 *  - Checks every intermediate segment against hazards (such as a bog or pond
 *    mid-paddock) and bends segments cleanly around them.
 *  - Keeps waypoints inside their traversable block polygons so nudging never
 *    draws a corridor outside the paddock fence.
 */

import type { Ring, Vec } from './geometry'
import {
  add,
  clamp,
  clampToField,
  distance,
  distanceToNearestRing,
  distanceToRing,
  dot,
  normalise,
  outwardNormalFromRing,
  pointInRing,
  projectInsideRing,
  ringCentroid,
  rotate,
  scale,
  segmentDistanceToRing,
  sub,
  vec,
} from './geometry'
import * as dmath from './detmath'

export interface Corridor {
  /** The route, in normalised field space. */
  points: [number, number][]
  /** How wide the mob is expected to travel, in normalised units. */
  width: number
}

export interface PlanRequest {
  fromBlock: Ring
  toBlock: Ring
  /** The opening between the blocks. Every move goes through it. */
  gate: Vec
  exclusions?: Ring[]
  metresPerUnit: number
  /** Head count, which is what decides how wide the mob travels. */
  head?: number
  /** Clearance the route keeps from any hazard. */
  clearanceM?: number
}

/**
 * Default clearance from a hazard, in metres.
 *
 * Wider than the standoff distance on purpose. Standoff is how close the
 * aircraft may come to the animals; this is how close the animals may be
 * walked to a road, and being wrong about the second is far more expensive.
 */
const DEFAULT_CLEARANCE_M = 45

/** How many times a waypoint is nudged before the planner gives up on it. */
const MAX_NUDGES = 28

/**
 * How wide a mob travels, in normalised units.
 *
 * Grows with the square root of head count rather than linearly: a mob spreads
 * over an area, so doubling the numbers widens the front by about 40 per cent,
 * not by 100.
 */
function mobWidth(head: number, metresPerUnit: number): number {
  const metres = 12 + Math.sqrt(Math.max(head, 1)) * 4
  return metres / metresPerUnit
}

/**
 * Push a point perpendicularly away from the nearest hazard edge until it has
 * the clearance asked for, while keeping it inside its traversable block when
 * supplied.
 */
function nudgeClear(point: Vec, exclusions: Ring[], clearance: number, stayInside?: Ring): Vec {
  if (exclusions.length === 0)
    return stayInside && stayInside.length >= 3 ? projectInsideRing(point, stayInside) : point

  let current = point

  for (let step = 0; step < MAX_NUDGES; step++) {
    let nearestRing: Ring | null = null
    let nearest = Number.POSITIVE_INFINITY

    for (const ring of exclusions) {
      const gap = distanceToRing(current, ring)
      if (gap < nearest) {
        nearest = gap
        nearestRing = ring
      }
    }

    if (!nearestRing || nearest >= clearance)
      return current

    const push = outwardNormalFromRing(current, nearestRing)
    const stepSize = Math.max(clearance - nearest + clearance * 0.08, clearance * 0.25)
    let next = clampToField(add(current, scale(push, stepSize)))

    // Keep waypoints inside their paddock block unless projecting back would
    // shove the point inside a hazard.
    if (stayInside && stayInside.length >= 3 && !pointInRing(next, stayInside)) {
      const projected = projectInsideRing(next, stayInside)
      if (distanceToNearestRing(projected, exclusions) > nearest)
        next = projected
    }

    if (distance(next, current) < 1e-5)
      break
    current = next
  }

  return current
}

/**
 * Bend a single corridor leg around any interior hazard it cuts across or
 * brushes too closely.
 */
function bendSegmentAroundHazards(
  a: Vec,
  b: Vec,
  exclusions: Ring[],
  clearance: number,
  stayInside?: Ring,
): Vec[] {
  if (exclusions.length === 0 || distance(a, b) < 1e-4)
    return []

  let worstRing: Ring | null = null
  let worstGap = clearance

  for (const ring of exclusions) {
    const gap = segmentDistanceToRing(a, b, ring)
    if (gap < worstGap) {
      worstGap = gap
      worstRing = ring
    }
  }

  if (!worstRing)
    return []

  // Try deflecting the segment midpoint left vs. right of the leg, expanding
  // the offset until both sub-segments (a -> cand) and (cand -> b) clear the
  // hazard cleanly rather than clipping its corners.
  const mid = vec((a.x + b.x) / 2, (a.y + b.y) / 2)
  const dir = normalise(sub(b, a))
  const leftNormal = rotate(dir, -Math.PI / 2)
  const rightNormal = rotate(dir, Math.PI / 2)

  const expandSide = (normal: Vec): Vec => {
    let best = nudgeClear(clampToField(add(mid, scale(normal, clearance * 1.2))), exclusions, clearance, stayInside)
    for (let mult = 1.6; mult <= 3.6; mult += 0.5) {
      const segGap = Math.min(
        ...exclusions.map(r => Math.min(segmentDistanceToRing(a, best, r), segmentDistanceToRing(best, b, r))),
      )
      if (segGap >= clearance)
        break
      const next = nudgeClear(clampToField(add(mid, scale(normal, clearance * mult))), exclusions, clearance, stayInside)
      const nextGap = Math.min(
        ...exclusions.map(r => Math.min(segmentDistanceToRing(a, next, r), segmentDistanceToRing(next, b, r))),
      )
      if (nextGap > segGap)
        best = next
    }
    return best
  }

  const leftCand = expandSide(leftNormal)
  const rightCand = expandSide(rightNormal)

  const scoreCandidate = (cand: Vec): number => {
    const segClear = Math.min(
      ...exclusions.map(r => Math.min(segmentDistanceToRing(a, cand, r), segmentDistanceToRing(cand, b, r))),
    )
    const inBlockBonus = (!stayInside || stayInside.length < 3 || pointInRing(cand, stayInside)) ? 0.05 : 0
    return segClear + inBlockBonus
  }

  const chosen = scoreCandidate(leftCand) >= scoreCandidate(rightCand) ? leftCand : rightCand
  const chosenGap = Math.min(
    ...exclusions.map(r => Math.min(segmentDistanceToRing(a, chosen, r), segmentDistanceToRing(chosen, b, r))),
  )

  // Multi-obstacle visibility-graph shortest-path fallback: when 2+ hazards
  // create a narrow channel or concave trap that a single midpoint bend still
  // brushes (< 90% of requested clearance), route through Minkowski-inflated
  // hazard vertices via Dijkstra.
  if (exclusions.length >= 2 && chosenGap < clearance * 0.9) {
    const graphNodes: Vec[] = [a, b]
    const inflate = clearance * 1.18
    for (const ring of exclusions) {
      for (const [vx, vy] of ring) {
        const pt = vec(vx, vy)
        const out = outwardNormalFromRing(pt, ring)
        const cand = nudgeClear(clampToField(add(pt, scale(out, inflate))), exclusions, clearance, stayInside)
        if (distanceToNearestRing(cand, exclusions) >= clearance * 0.85)
          graphNodes.push(cand)
      }
    }

    const n = graphNodes.length
    const dist = Array.from({ length: n }, () => Number.POSITIVE_INFINITY)
    const prev = Array.from({ length: n }, () => -1)
    const visited = Array.from({ length: n }, () => false)
    dist[0] = 0

    const segClear = (u: Vec, v: Vec): boolean => {
      for (const ring of exclusions) {
        if (segmentDistanceToRing(u, v, ring) < clearance * 0.85)
          return false
      }
      return true
    }

    for (let iter = 0; iter < n; iter++) {
      let u = -1
      let bestD = Number.POSITIVE_INFINITY
      for (let i = 0; i < n; i++) {
        if (!visited[i] && dist[i]! < bestD) {
          bestD = dist[i]!
          u = i
        }
      }
      if (u === -1 || u === 1)
        break
      visited[u] = true
      for (let v = 0; v < n; v++) {
        if (visited[v] || v === u)
          continue
        const w = distance(graphNodes[u]!, graphNodes[v]!)
        if (dist[u]! + w < dist[v]! && segClear(graphNodes[u]!, graphNodes[v]!)) {
          dist[v] = dist[u]! + w
          prev[v] = u
        }
      }
    }

    if (prev[1] !== -1) {
      const path: Vec[] = []
      let cur = prev[1]!
      while (cur > 0) {
        path.push(graphNodes[cur]!)
        cur = prev[cur]!
      }
      path.reverse()
      if (path.length > 0)
        return path
    }
  }

  if (Math.min(distance(chosen, a), distance(chosen, b)) < 1e-3)
    return []

  return [chosen]
}

/**
 * The approach to the gate, and the departure from it.
 *
 * A mob is not turned at a gate, it is lined up at one. So the route gets a
 * waypoint a little back from the gate on each side, along the line between
 * the two blocks, which is what makes the funnel readable on the map and
 * stops the corridor from cutting the corner into a fence.
 */
function gateApproach(from: Vec, gate: Vec, to: Vec, width: number): { before: Vec, after: Vec } {
  const inbound = normalise(sub(gate, from))
  const outbound = normalise(sub(to, gate))
  const lead = Math.max(width, 0.02)

  return {
    before: clampToField(sub(gate, scale(inbound, lead))),
    after: clampToField(add(gate, scale(outbound, lead))),
  }
}

export function planCorridor(request: PlanRequest): Corridor {
  const {
    fromBlock,
    toBlock,
    gate,
    exclusions = [],
    metresPerUnit,
    head = 60,
    clearanceM = DEFAULT_CLEARANCE_M,
  } = request

  const clearance = clearanceM / metresPerUnit
  const width = mobWidth(head, metresPerUnit)

  const start = ringCentroid(fromBlock)
  const finish = ringCentroid(toBlock)
  const { before, after } = gateApproach(start, gate, finish, width)

  /*
   * The gate itself is never nudged. It is a hole in a fence: if it sits close
   * to a hazard then the move is close to that hazard, and moving the drawn
   * line off the only opening would draw a route the mob cannot take.
   */
  const startClear = nudgeClear(start, exclusions, clearance, fromBlock)
  const beforeClear = nudgeClear(before, exclusions, clearance, fromBlock)
  const afterClear = nudgeClear(after, exclusions, clearance, toBlock)
  const finishClear = nudgeClear(finish, exclusions, clearance, toBlock)

  const preGateDetour = bendSegmentAroundHazards(startClear, beforeClear, exclusions, clearance, fromBlock)
  const postGateDetour = bendSegmentAroundHazards(afterClear, finishClear, exclusions, clearance, toBlock)

  const route = [
    startClear,
    ...preGateDetour,
    beforeClear,
    gate,
    afterClear,
    ...postGateDetour,
    finishClear,
  ]

  // Consecutive waypoints that landed on top of one another after nudging add
  // nothing to the line and would show as a kink in the map.
  const points: [number, number][] = []
  for (const point of route) {
    const previous = points[points.length - 1]
    if (previous && Math.abs(previous[0] - point.x) < 1e-4 && Math.abs(previous[1] - point.y) < 1e-4)
      continue

    points.push([Number(point.x.toFixed(4)), Number(point.y.toFixed(4))])
  }

  return { points, width: Number(width.toFixed(4)) }
}

/**
 * The tightest the planned route comes to a hazard, in metres.
 */
export function corridorClearanceM(corridor: Corridor, exclusions: Ring[], metresPerUnit: number): number {
  if (exclusions.length === 0)
    return Number.POSITIVE_INFINITY

  let nearest = Number.POSITIVE_INFINITY
  for (const [x, y] of corridor.points)
    nearest = Math.min(nearest, distanceToNearestRing(vec(x, y), exclusions))

  for (let i = 1; i < corridor.points.length; i++) {
    const a = vec(corridor.points[i - 1]![0], corridor.points[i - 1]![1])
    const b = vec(corridor.points[i]![0], corridor.points[i]![1])
    for (const ring of exclusions)
      nearest = Math.min(nearest, segmentDistanceToRing(a, b, ring))
  }

  return Number((nearest * metresPerUnit).toFixed(1))
}

export interface CorridorMetrics {
  /** Total planned walk distance in metres. */
  distanceM: number
  /** Estimated calm walking time in minutes at `walkPaceMs`. */
  estimatedWalkMinutes: number
  /** Sharpest corner turn angle along the corridor in degrees (0 = straight). */
  maxTurnDeg: number
  /** Tightest clearance to any exclusion ring in metres (`Infinity` when none). */
  hazardClearanceM: number
  /** Number of corridor waypoints. */
  waypointCount: number
}

/**
 * Summarise walking distance, estimated calm duration, sharpest turn, and
 * hazard clearance for pre-authorisation farmer review.
 */
export function corridorMetrics(
  corridor: Corridor,
  exclusions: Ring[],
  metresPerUnit: number,
  walkPaceMs = 0.65,
): CorridorMetrics {
  let distanceM = 0
  let maxTurnDeg = 0

  for (let i = 1; i < corridor.points.length; i++) {
    const a = vec(corridor.points[i - 1]![0], corridor.points[i - 1]![1])
    const b = vec(corridor.points[i]![0], corridor.points[i]![1])
    distanceM += distance(a, b) * metresPerUnit
    if (i >= 2) {
      const prev = vec(corridor.points[i - 2]![0], corridor.points[i - 2]![1])
      const d1 = normalise(sub(a, prev))
      const d2 = normalise(sub(b, a))
      if ((d1.x !== 0 || d1.y !== 0) && (d2.x !== 0 || d2.y !== 0)) {
        const turnDeg = (dmath.acos(clamp(dot(d1, d2), -1, 1)) * 180) / Math.PI
        if (turnDeg > maxTurnDeg)
          maxTurnDeg = turnDeg
      }
    }
  }

  const pace = Math.max(walkPaceMs, 0.25)
  const hazardClearanceM = corridorClearanceM(corridor, exclusions, metresPerUnit)
  return {
    distanceM: Number(distanceM.toFixed(1)),
    estimatedWalkMinutes: Number((distanceM / (pace * 60)).toFixed(2)),
    maxTurnDeg: Number(maxTurnDeg.toFixed(1)),
    hazardClearanceM,
    waypointCount: corridor.points.length,
  }
}

/**
 * How far out the aircraft takes up station before it starts, as a multiple of
 * the standoff.
 *
 * It arrives from outside the flight zone and closes in, rather than appearing
 * at working distance. Stock that have something turn up on top of them react
 * to the arrival rather than to the pressure, and with a flighty mob that
 * first shock is enough to break it before the move has begun.
 */
export const LAUNCH_STANDOFF_MULTIPLE = 2.8

/**
 * Where the drone sits to start the move.
 *
 * Behind the mob relative to the first leg of the corridor, which is the
 * position a drover takes: pressure has to come from the side you want them
 * to leave.
 */
export function launchPosition(corridor: Corridor, mob: Vec, standoff: number): Vec {
  const next = corridor.points[1] ?? corridor.points[0]
  if (!next)
    return mob

  const heading = normalise(sub(vec(next[0], next[1]), mob))
  if (heading.x === 0 && heading.y === 0)
    return clampToField(add(mob, scale(rotate(vec(0, 1), 0), standoff)))

  return clampToField(sub(mob, scale(heading, standoff)))
}

export interface ChainedBlock {
  id: number
  boundary: Ring
}

export interface GateLink {
  fromFieldId: number
  toFieldId: number
  gate: Vec
}

/**
 * Shortest multi-hop paddock path over a farm's surveyed gate graph.
 * Uses Euclidean distance-weighted Dijkstra when `fieldCentroids` are supplied
 * (preferring shorter walking distances over merely fewer hops), and falls back
 * to unweighted BFS otherwise.
 */
export function shortestGatePath(
  startFieldId: number,
  goalFieldId: number,
  links: GateLink[],
  blockedFieldIds: Set<number> = new Set(),
  fieldCentroids?: Map<number, Vec>,
): { fieldIds: number[], gates: Vec[] } | null {
  if (startFieldId === goalFieldId)
    return { fieldIds: [startFieldId], gates: [] }

  const adj = new Map<number, { next: number, gate: Vec }[]>()
  for (const link of links) {
    const a = adj.get(link.fromFieldId) ?? []
    a.push({ next: link.toFieldId, gate: link.gate })
    adj.set(link.fromFieldId, a)
    const b = adj.get(link.toFieldId) ?? []
    b.push({ next: link.fromFieldId, gate: link.gate })
    adj.set(link.toFieldId, b)
  }

  if (fieldCentroids && fieldCentroids.size > 0) {
    interface Node {
      id: number
      cost: number
      fieldIds: number[]
      gates: Vec[]
    }
    const bestCost = new Map<number, number>([[startFieldId, 0]])
    const open: Node[] = [{ id: startFieldId, cost: 0, fieldIds: [startFieldId], gates: [] }]

    while (open.length > 0) {
      open.sort((a, b) => a.cost - b.cost)
      const cur = open.shift()!
      if (cur.cost > (bestCost.get(cur.id) ?? Number.POSITIVE_INFINITY))
        continue
      if (cur.id === goalFieldId)
        return { fieldIds: cur.fieldIds, gates: cur.gates }

      const curPos = fieldCentroids.get(cur.id)
      for (const edge of adj.get(cur.id) ?? []) {
        if (edge.next !== goalFieldId && blockedFieldIds.has(edge.next))
          continue
        const nextPos = fieldCentroids.get(edge.next)
        const hopCost = curPos && nextPos
          ? distance(curPos, edge.gate) + distance(edge.gate, nextPos)
          : 1
        const nextCost = cur.cost + Math.max(hopCost, 1e-4)
        if (nextCost < (bestCost.get(edge.next) ?? Number.POSITIVE_INFINITY)) {
          bestCost.set(edge.next, nextCost)
          open.push({
            id: edge.next,
            cost: nextCost,
            fieldIds: [...cur.fieldIds, edge.next],
            gates: [...cur.gates, edge.gate],
          })
        }
      }
    }
    return null
  }

  const visited = new Set<number>([startFieldId])
  const queue: { id: number, fieldIds: number[], gates: Vec[] }[] = [
    { id: startFieldId, fieldIds: [startFieldId], gates: [] },
  ]

  while (queue.length > 0) {
    const cur = queue.shift()!
    for (const edge of adj.get(cur.id) ?? []) {
      if (visited.has(edge.next))
        continue
      if (edge.next !== goalFieldId && blockedFieldIds.has(edge.next))
        continue

      const nextPath = {
        id: edge.next,
        fieldIds: [...cur.fieldIds, edge.next],
        gates: [...cur.gates, edge.gate],
      }
      if (edge.next === goalFieldId)
        return { fieldIds: nextPath.fieldIds, gates: nextPath.gates }

      visited.add(edge.next)
      queue.push(nextPath)
    }
  }

  return null
}

/**
 * Plan a continuous multi-gate corridor across 2 or more chained paddocks.
 */
export function planChainedCorridor(
  blocks: Ring[],
  gates: Vec[],
  metresPerUnit: number,
  options: { exclusions?: Ring[], head?: number, clearanceM?: number } = {},
): Corridor {
  if (blocks.length < 2 || gates.length === 0)
    return { points: blocks[0] ? [[Number(ringCentroid(blocks[0]).x.toFixed(4)), Number(ringCentroid(blocks[0]).y.toFixed(4))]] : [], width: 0.04 }

  const combined: [number, number][] = []
  let width = 0.04

  const hops = Math.min(blocks.length - 1, gates.length)
  for (let i = 0; i < hops; i++) {
    const fromC = ringCentroid(blocks[i]!)
    const toC = ringCentroid(blocks[i + 1]!)
    const legVec = sub(toC, fromC)
    const legLen = dmath.hypot(legVec.x, legVec.y)
    if (legLen > 0.05) {
      const gate = gates[i]!
      const proj = ((gate.x - fromC.x) * legVec.x + (gate.y - fromC.y) * legVec.y) / (legLen * legLen)
      if (proj < -0.25 || proj > 1.25) {
        throw new RangeError(`Chained corridor gate[${i}] is out of order relative to blocks[${i}] -> blocks[${i + 1}] (projection=${proj.toFixed(2)}).`)
      }
    }
    const leg = planCorridor({
      fromBlock: blocks[i]!,
      toBlock: blocks[i + 1]!,
      gate: gates[i]!,
      exclusions: options.exclusions,
      metresPerUnit,
      head: options.head,
      clearanceM: options.clearanceM,
    })
    width = leg.width
    for (const pt of leg.points) {
      const prev = combined[combined.length - 1]
      if (prev && Math.abs(prev[0] - pt[0]) < 1e-4 && Math.abs(prev[1] - pt[1]) < 1e-4)
        continue
      combined.push(pt)
    }
  }

  return { points: combined, width }
}
