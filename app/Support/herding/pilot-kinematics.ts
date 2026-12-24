/** How the mob is moving: its rear, its spread, its pace along the corridor and what it is about to run into. */

import type { Track } from './distress'
import type { Ring, Vec } from './geometry'
import type { Corridor } from './planner'
import { clamp, closestPointOnSegment, cross, distance, distanceToNearestRing, distanceToSegment, dot, length, normalise, outwardNormalFromRing, pointInRing, sub, vec } from './geometry'
import * as dmath from './detmath'

/**
 * The animal furthest back along the direction of travel, excluding stationary
 * immobile stragglers far behind the mob.
 */
export function rearmostActive(
  animals: Vec[],
  middle: Vec,
  heading: Vec,
  immobileSet: Set<number>,
): Vec {
  let furthest = middle
  let lowest = Number.POSITIVE_INFINITY

  for (let i = 0; i < animals.length; i++) {
    if (immobileSet.has(i))
      continue
    const animal = animals[i]!
    const offset = sub(animal, middle)
    const along = dot(offset, heading)
    if (along < lowest) {
      lowest = along
      furthest = animal
    }
  }

  return furthest
}

/** Tail percentile along the corridor heading for tail-aware gate advancement. */
export function tailPercentilePoint(
  animals: Vec[],
  middle: Vec,
  heading: Vec,
  immobileSet: Set<number>,
  quantile = 0.15,
): Vec {
  const projections: { along: number, pos: Vec }[] = []
  for (let i = 0; i < animals.length; i++) {
    if (immobileSet.has(i))
      continue
    const pos = animals[i]!
    projections.push({ along: dot(sub(pos, middle), heading), pos })
  }
  if (projections.length === 0)
    return middle

  projections.sort((a, b) => a.along - b.along)
  const idx = Math.floor(clamp(quantile, 0, 1) * (projections.length - 1))
  return projections[idx]!.pos
}

/**
 * Compute front-quarter vs. rear-quarter forward velocities (for accordion
 * compression detection) and front lateral offset from the corridor leg (for
 * lead-shoulder flank bending).
 */
export function herdFrontRearKinematics(
  tracks: Track[],
  middle: Vec,
  heading: Vec,
  target: Vec,
  metresPerUnit: number,
  dt: number,
  immobileSet: Set<number>,
): { frontVelMs: number, rearVelMs: number, frontLateralDriftM: number } {
  if (tracks.length < 4)
    return { frontVelMs: 0, rearVelMs: 0, frontLateralDriftM: 0 }

  const items: { along: number, fwdMs: number, pos: Vec }[] = []
  const toMs = metresPerUnit / dt
  for (let i = 0; i < tracks.length; i++) {
    if (immobileSet.has(i))
      continue
    const t = tracks[i]!
    items.push({
      along: dot(sub(t.position, middle), heading),
      fwdMs: dot(t.velocity, heading) * toMs,
      pos: t.position,
    })
  }
  if (items.length < 4)
    return { frontVelMs: 0, rearVelMs: 0, frontLateralDriftM: 0 }

  items.sort((a, b) => a.along - b.along)
  const q = Math.max(1, Math.floor(items.length * 0.25))
  let rearSum = 0
  let frontSum = 0
  let frontX = 0
  let frontY = 0
  for (let i = 0; i < q; i++) {
    rearSum += items[i]!.fwdMs
    const f = items[items.length - 1 - i]!
    frontSum += f.fwdMs
    frontX += f.pos.x
    frontY += f.pos.y
  }

  const frontPos = vec(frontX / q, frontY / q)
  const closestOnLine = closestPointOnSegment(frontPos, middle, target)
  const lateralVec = sub(frontPos, closestOnLine)
  // Signed lateral offset: positive when front drifts right of heading.
  const sign = cross(heading, lateralVec) >= 0 ? 1 : -1
  const frontLateralDriftM = sign * length(lateralVec) * metresPerUnit

  return {
    frontVelMs: frontSum / q,
    rearVelMs: rearSum / q,
    frontLateralDriftM,
  }
}

/**
 * Shortest predicted time (seconds) until any moving animal enters an
 * exclusion hazard, plus the critical hazard ring and animal position.
 */
export function hazardInterceptCheck(
  tracks: Track[],
  exclusions: Ring[],
  metresPerUnit: number,
  dt: number,
): { minTimeS: number, animalPos: Vec | null, hazardRing: Ring | null } {
  if (exclusions.length === 0 || tracks.length === 0)
    return { minTimeS: Number.POSITIVE_INFINITY, animalPos: null, hazardRing: null }

  const toMs = metresPerUnit / dt
  let minTimeS = Number.POSITIVE_INFINITY
  let animalPos: Vec | null = null
  let hazardRing: Ring | null = null

  for (const track of tracks) {
    const speedMs = length(track.velocity) * toMs
    if (speedMs < 0.45)
      continue
    const velDir = normalise(track.velocity)

    for (const ring of exclusions) {
      const gapM = distanceToNearestRing(track.position, [ring]) * metresPerUnit
      if (gapM > 45)
        continue
      const outward = outwardNormalFromRing(track.position, ring)
      // Negative dot with outward normal means moving TOWARD the hazard.
      const closingMs = -dot(velDir, outward) * speedMs
      if (closingMs <= 0.35)
        continue
      const tti = gapM / closingMs
      if (tti < minTimeS) {
        minTimeS = tti
        animalPos = track.position
        hazardRing = ring
      }
    }
  }

  return { minTimeS, animalPos, hazardRing }
}

/**
 * Compute dynamic balance-point bias from the leading 30% of active animals'
 * actual heading vector (`leadHeading`), catching front-end drift before the
 * flock swings off the corridor.
 */
export function leadHeadingBalanceBiasRad(
  tracks: Track[],
  middle: Vec,
  heading: Vec,
  confirmedImmobileSet: Set<number>,
  metresPerUnit: number,
  dt: number,
): number {
  const toMs = metresPerUnit / dt
  const scored: { along: number, vx: number, vy: number, spd: number }[] = []
  for (let i = 0; i < tracks.length; i++) {
    if (confirmedImmobileSet.has(i))
      continue
    const t = tracks[i]!
    const spd = length(t.velocity) * toMs
    scored.push({
      along: dot(sub(t.position, middle), heading),
      vx: t.velocity.x,
      vy: t.velocity.y,
      spd,
    })
  }
  if (scored.length < 4)
    return 0

  scored.sort((a, b) => b.along - a.along)
  const leadCount = Math.max(2, Math.floor(scored.length * 0.3))
  let sumX = 0
  let sumY = 0
  let moving = 0
  for (let i = 0; i < leadCount; i++) {
    const item = scored[i]!
    if (item.spd >= 0.35) {
      // Weight faster natural leaders slightly stronger.
      const w = 1 + clamp(item.spd / 1.5, 0, 1)
      sumX += item.vx * w
      sumY += item.vy * w
      moving++
    }
  }
  if (moving === 0)
    return 0

  const leadDir = normalise(vec(sumX, sumY))
  const sinDrift = cross(heading, leadDir) // + when leaders veer right of corridor
  if (Math.abs(sinDrift) < 0.24) // ~14 deg deadband
    return 0

  // Step onto the right rear quarter (negative angle) when leaders veer right,
  // or left rear quarter (positive angle) when leaders veer left.
  return clamp(-sinDrift * 0.36, -0.32, 0.32)
}

/**
 * Measure the angular half-width of the active flock as seen from the rear
 * working station so Border Collie wearing arcs automatically match mob width.
 */
export function mobRearAngularSpanRad(
  animals: Vec[],
  middle: Vec,
  heading: Vec,
  standoffM: number,
  confirmedImmobileSet: Set<number>,
  metresPerUnit: number,
): number {
  let maxHalfWidthM = 0
  for (let i = 0; i < animals.length; i++) {
    if (confirmedImmobileSet.has(i))
      continue
    const rel = sub(animals[i]!, middle)
    const acrossM = Math.abs(cross(heading, rel)) * metresPerUnit
    if (acrossM > maxHalfWidthM)
      maxHalfWidthM = acrossM
  }
  return clamp(dmath.atan2(maxHalfWidthM * 0.85, Math.max(standoffM, 20)), 0.14, 0.48)
}

/**
 * Detect animals sliding past the left or right gate post near the dividing
 * fence so the aircraft glides onto that gate-post shoulder to funnel them in.
 */
export function detectGatePostLeak(
  animals: Vec[],
  gate: Vec | undefined,
  gateWidthM: number,
  heading: Vec,
  origin: Ring | undefined,
  confirmedImmobileSet: Set<number>,
  metresPerUnit: number,
): -1 | 0 | 1 {
  if (!gate)
    return 0

  const halfGateM = Math.max(gateWidthM * 0.5, 6)
  let leftLeak = 0
  let rightLeak = 0

  for (let i = 0; i < animals.length; i++) {
    if (confirmedImmobileSet.has(i))
      continue
    const pos = animals[i]!
    if (origin && !pointInRing(pos, origin))
      continue
    const rel = sub(pos, gate)
    const alongM = dot(rel, heading) * metresPerUnit
    const acrossM = cross(heading, rel) * metresPerUnit
    // Within 38 m in front of the dividing fence and spilling wider than the gate post.
    if (alongM > -38 && alongM < 8 && Math.abs(acrossM) > halfGateM * 0.85) {
      if (acrossM < 0)
        leftLeak += Math.abs(acrossM) - halfGateM * 0.85
      else
        rightLeak += Math.abs(acrossM) - halfGateM * 0.85
    }
  }

  if (leftLeak < 9 && rightLeak < 9)
    return 0
  return rightLeak >= leftLeak ? 1 : -1
}

/**
 * Worst distance (m) from any juvenile (lamb/calf) to its nearest adult, for
 * proactive maternal wait-and-call pacing BEFORE a pair split occurs.
 */
export function maxJuvenileSeparationM(tracks: Track[], metresPerUnit: number): number {
  let worst = 0
  for (let i = 0; i < tracks.length; i++) {
    const a = tracks[i]!
    if (a.sizeClass !== 'juvenile')
      continue
    let nearestAdult = Number.POSITIVE_INFINITY
    for (let j = 0; j < tracks.length; j++) {
      if (i === j || tracks[j]!.sizeClass === 'juvenile')
        continue
      nearestAdult = Math.min(nearestAdult, distance(a.position, tracks[j]!.position) * metresPerUnit)
    }
    if (Number.isFinite(nearestAdult) && nearestAdult > worst)
      worst = nearestAdult
  }
  return worst
}

/**
 * One tick of control. Mutates `memory`, carrying the de-escalation state
 * machine, quiet-flight velocity state, ratcheted floors, and breach timers.
 */
/**
 * Compute the steepest upcoming turn angle (degrees) along `corridor.points`
 * ahead of `pos` so the pilot can gently pace down approaching sharp bends.
 */
export function upcomingCorridorBendDeg(corridor: Corridor, pos: Vec): number {
  const pts = corridor.points
  if (pts.length < 3)
    return 0
  let bestIdx = 0
  let bestDist = Number.POSITIVE_INFINITY
  for (let i = 0; i < pts.length - 1; i++) {
    const a = vec(pts[i]![0], pts[i]![1])
    const b = vec(pts[i + 1]![0], pts[i + 1]![1])
    const d = distanceToSegment(pos, a, b)
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  }
  const idx = Math.min(bestIdx, pts.length - 3)
  const p0 = vec(pts[idx]![0], pts[idx]![1])
  const p1 = vec(pts[idx + 1]![0], pts[idx + 1]![1])
  const p2 = vec(pts[idx + 2]![0], pts[idx + 2]![1])
  if (distance(p0, p1) < 0.04 || distance(p1, p2) < 0.04)
    return 0
  const v1 = normalise(sub(p1, p0))
  const v2 = normalise(sub(p2, p1))
  if (length(v1) < 1e-6 || length(v2) < 1e-6)
    return 0
  const cos = clamp(dot(v1, v2), -1, 1)
  const deg = (dmath.acos(cos) * 180) / Math.PI
  return deg > 135 ? 0 : deg
}
