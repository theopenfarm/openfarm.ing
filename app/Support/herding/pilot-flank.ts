/** Which way round the mob to fly, and how to lean its heading away from hazards and fences. */

import type { Ring, Vec } from './geometry'
import type { AirspaceObstacle } from './pilot-types'
import { add, clamp, closestFencePoint, cross, distance, distanceToNearestRing, dot, length, normalise, outwardNormalFromRing, rotate, scale, sub, vec } from './geometry'
import { MAX_STEER, STEER_LOOKAHEAD_M } from './pilot-tuning'

/**
 * Lightweight 3-arc predictive lookahead scorer (`left`, `center`, `right`).
 * Evaluates candidate flanking arcs 4 seconds ahead against corridor push
 * alignment, hazard clearance, and rear blind-spot avoidance.
 */
export function chooseBestFlankArc(
  candidates: Vec[],
  drone: Vec,
  mobCenter: Vec,
  heading: Vec,
  exclusions: Ring[],
  airspaceObstacles: AirspaceObstacle[],
  altitudeM: number,
  metresPerUnit: number,
): Vec {
  if (candidates.length === 0)
    return drone

  let best = candidates[0]!
  let bestScore = Number.NEGATIVE_INFINITY

  for (const cand of candidates) {
    // Predicted push vector from candidate onto mob centroid.
    const pushDir = normalise(sub(mobCenter, cand))
    const align = dot(pushDir, heading)
    // Prefer staying outside the dead-center rear blind spot (|cross| >= 0.16).
    const offBlindSpot = Math.abs(cross(heading, pushDir)) >= 0.15 ? 0.12 : -0.08
    const hazClear = exclusions.length > 0
      ? Math.min(distanceToNearestRing(cand, exclusions) * metresPerUnit, 50) / 50
      : 1
    const obsPenalty = airspaceObstacles.some(o =>
      altitudeM < o.maxHeightM + 10 && distanceToNearestRing(cand, [o.ring]) * metresPerUnit < (o.clearanceM ?? 14),
    )
      ? -2.0
      : 0
    const smoothCost = -distance(cand, drone) * metresPerUnit * 0.004
    const score = align * 1.4 + offBlindSpot + hazClear * 0.65 + obsPenalty + smoothCost
    if (score > bestScore) {
      bestScore = score
      best = cand
    }
  }

  return best
}

/**
 * Compute a smooth lateral flank-wearing angle based on the actual left/right
 * width and trailing lag of active animals, just like a sheepdog weaving
 * behind the wings of a flock to keep outer flanks tucked in.
 */
export function flankWearingBiasRad(
  animals: Vec[],
  middle: Vec,
  heading: Vec,
  confirmedImmobileSet: Set<number>,
  metresPerUnit: number,
): number {
  let leftLagScore = 0
  let rightLagScore = 0

  for (let i = 0; i < animals.length; i++) {
    if (confirmedImmobileSet.has(i))
      continue
    const rel = sub(animals[i]!, middle)
    const alongM = dot(rel, heading) * metresPerUnit
    const acrossM = cross(heading, rel) * metresPerUnit // +right, -left
    const absAcross = Math.abs(acrossM)

    // Weight animals that are either spilling wide laterally (> 16 m) OR
    // lagging behind the mob center (< -10 m).
    if (absAcross > 16 || alongM < -12) {
      const lagWeight = clamp((-alongM + 10) / 35, 0.3, 2.0) * clamp(absAcross / 24, 0.25, 2.0)
      if (acrossM < 0)
        leftLagScore += lagWeight
      else if (acrossM > 0)
        rightLagScore += lagWeight
    }
  }

  const diff = rightLagScore - leftLagScore
  const total = rightLagScore + leftLagScore
  if (total < 1.2)
    return 0
  return clamp((-diff / Math.max(total, 1)) * 0.34, -0.34, 0.34)
}

/**
 * Flank-aware hazard steering.
 */
export function steerAround(
  animals: Vec[],
  middle: Vec,
  heading: Vec,
  exclusions: Ring[],
  metresPerUnit: number,
): Vec {
  if (exclusions.length === 0)
    return heading

  const lookahead = STEER_LOOKAHEAD_M / metresPerUnit
  const ahead = add(middle, scale(heading, lookahead))
  const aheadClearance = distanceToNearestRing(ahead, exclusions) * metresPerUnit

  let nearestAnimalClearance = Number.POSITIVE_INFINITY
  let nearestAnimal: Vec | null = null
  let nearestRing: Ring | null = null

  for (const animal of animals) {
    for (const ring of exclusions) {
      const gap = distanceToNearestRing(animal, [ring]) * metresPerUnit
      if (gap < nearestAnimalClearance) {
        nearestAnimalClearance = gap
        nearestAnimal = animal
        nearestRing = ring
      }
    }
  }

  const effectiveClearance = Math.min(aheadClearance, nearestAnimalClearance * 1.15)
  if (effectiveClearance >= STEER_LOOKAHEAD_M)
    return heading

  const urgency = clamp(1 - effectiveClearance / STEER_LOOKAHEAD_M, 0, 1)
  const turn = MAX_STEER * urgency

  const leftHeading = rotate(heading, -turn)
  const rightHeading = rotate(heading, turn)
  const leftClear = distanceToNearestRing(add(middle, scale(leftHeading, lookahead)), exclusions)
  const rightClear = distanceToNearestRing(add(middle, scale(rightHeading, lookahead)), exclusions)

  let chosen = normalise(leftClear > rightClear ? leftHeading : rightHeading)

  if (nearestAnimal && nearestRing && nearestAnimalClearance < 45) {
    const awayFromHazard = outwardNormalFromRing(nearestAnimal, nearestRing)
    const flankUrgency = clamp(1 - nearestAnimalClearance / 45, 0, 1) * 0.65
    chosen = normalise(add(scale(chosen, 1 - flankUrgency), scale(awayFromHazard, flankUrgency)))
  }

  return chosen.x === 0 && chosen.y === 0 ? heading : chosen
}

/**
 * Prevent fence-pinning and corner traps away from the gate mouth.
 */
export function avoidFencePinning(
  middle: Vec,
  heading: Vec,
  origin: Ring | undefined,
  gate: Vec | undefined,
  gateWidthM: number,
  metresPerUnit: number,
): Vec {
  if (!origin || origin.length < 3)
    return heading

  if (gate && distance(middle, gate) * metresPerUnit < 75)
    return heading

  const gateHalf = (gateWidthM * 0.8) / metresPerUnit
  const hit = closestFencePoint(middle, origin, gate, gateHalf)
  const fenceGapM = hit.distance * metresPerUnit
  if (fenceGapM > 26 || fenceGapM < 1e-4)
    return heading

  const toFence = normalise(sub(hit.point, middle))
  const intoFence = dot(heading, toFence)
  if (intoFence <= 0.3)
    return heading

  const tangentA = vec(-toFence.y, toFence.x)
  const tangentB = vec(toFence.y, -toFence.x)
  const goalDir = gate ? normalise(sub(gate, middle)) : heading
  const alongFence = dot(tangentA, goalDir) >= dot(tangentB, goalDir) ? tangentA : tangentB

  const blend = clamp((1 - fenceGapM / 26) * intoFence, 0, 0.85)
  const steered = normalise(add(scale(heading, 1 - blend), scale(alongFence, blend)))
  return steered.x === 0 && steered.y === 0 ? heading : steered
}
