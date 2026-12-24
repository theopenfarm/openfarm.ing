/** Never too close: slant range, the per-animal standoff barrier and the way round a mob in between. */

import type { DistressReading, Track } from './distress'
import type { Ring, Vec } from './geometry'
import type { AirspaceObstacle } from './pilot-types'
import { add, clamp, clampToField, distance, distanceToNearestRing, distanceToSegment, dot, length, normalise, outwardNormalFromRing, scale, sub, vec } from './geometry'
import { STANDOFF_CUSHION_M } from './pilot-tuning'
import * as dmath from './detmath'

/** Slant range from the aircraft to the nearest animal, in metres. */
export function slantRangeM(tracks: Track[], drone: Vec, altitudeM: number, metresPerUnit: number): {
  slantM: number
  nearestIndex: number
} {
  if (tracks.length === 0)
    return { slantM: Number.POSITIVE_INFINITY, nearestIndex: -1 }

  let bestGround = Number.POSITIVE_INFINITY
  let nearestIndex = 0
  for (let i = 0; i < tracks.length; i++) {
    const g = distance(tracks[i]!.position, drone)
    if (g < bestGround) {
      bestGround = g
      nearestIndex = i
    }
  }

  return {
    slantM: dmath.hypot(bestGround * metresPerUnit, altitudeM),
    nearestIndex,
  }
}

/**
 * Minimum working altitude AGL needed to keep the full width of the mob inside
 * the camera's horizontal frustum so the front flank never goes blind.
 */
export function minObservationAltitudeM(
  mobSpanM: number,
  groundOffsetM: number,
  horizontalFovDeg: number,
  maxAltitudeM: number,
): number {
  const halfFovRad = (clamp(horizontalFovDeg, 35, 110) * Math.PI) / 360
  const reqSlant = (mobSpanM * 0.55) / Math.max(dmath.tan(halfFovRad), 0.25)
  const reqAlt = Math.sqrt(Math.max(reqSlant * reqSlant - groundOffsetM * groundOffsetM, 0))
  return Number(clamp(reqAlt, 0, maxAltitudeM * 0.75).toFixed(1))
}

/**
 * Hard Control Barrier Function (CBF) projection: keeps `candidate` strictly
 * outside every animal's standoff sphere (inflated by tracker uncertainty
 * sigma and personal distress), outside airspace/road exclusions, and clear of
 * any 3D vertical obstacle (power lines, tall trees, barns) when below its top.
 */
export function enforceStandoffBarrier(
  candidate: Vec,
  currentDrone: Vec,
  altitudeM: number,
  tracks: Track[],
  distress: DistressReading,
  persistentStress: Map<string | number, number>,
  baseMinStandoffM: number,
  uncertaintySigmaM: number,
  exclusions: Ring[],
  airspaceObstacles: AirspaceObstacle[],
  metresPerUnit: number,
  confirmedImmobileSet?: Set<number>,
): Vec {
  let pos = clampToField(candidate)
  const approachSet = distress.approachingDroneIndices.length > 0 ? new Set(distress.approachingDroneIndices) : null
  const sigmaCushionM = clamp(uncertaintySigmaM * 1.5, 0, 6)
  const baseRadiusM = baseMinStandoffM + STANDOFF_CUSHION_M + sigmaCushionM
  const reqGroundFor = (factor: number): number => {
    const reqSlantM = baseRadiusM * factor
    return Math.max(
      reqSlantM * 0.55,
      Math.sqrt(Math.max(reqSlantM * reqSlantM - altitudeM * altitudeM, 0)),
    ) / metresPerUnit
  }
  const reqBase = reqGroundFor(1.0)
  const reqAnxious = reqGroundFor(1.25)
  const reqApproach = reqGroundFor(1.45)
  const reqImmobile = reqGroundFor(1.65)
  const hasImmobile = (confirmedImmobileSet?.size ?? 0) > 0

  for (let pass = 0; pass < 4; pass++) {
    let pushed = false

    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i]!
      const animal = t.position
      const isImmobile = hasImmobile && confirmedImmobileSet!.has(i)
      const isApproaching = approachSet !== null && approachSet.has(i)
      let reqGround = reqBase
      if (isImmobile) {
        reqGround = reqImmobile
      }
      else if (isApproaching) {
        reqGround = reqApproach
      }
      else {
        const score = distress.scores[i] ?? 0
        const memStress = t.id != null ? (persistentStress.get(t.id) ?? 0) : 0
        if (score >= 0.4 || memStress >= 0.35)
          reqGround = reqAnxious
      }
      const dx = pos.x - animal.x
      const dy = pos.y - animal.y
      const gapSq = dx * dx + dy * dy

      if (gapSq < reqGround * reqGround) {
        const gap = Math.sqrt(gapSq)
        const away = gap > 1e-6
          ? { x: dx / gap, y: dy / gap }
          : normalise(sub(currentDrone, animal))
        const dir = away.x === 0 && away.y === 0 ? vec(0, -1) : away
        pos = clampToField(add(animal, scale(dir, reqGround)))
        pushed = true
      }
    }

    for (const ring of exclusions) {
      const clearance = distanceToNearestRing(pos, [ring]) * metresPerUnit
      if (clearance < 8) {
        const out = outwardNormalFromRing(pos, ring)
        pos = clampToField(add(pos, scale(out, (10 - clearance) / metresPerUnit)))
        pushed = true
      }
    }

    // 3D vertical airspace obstacles: keep lateral clearance whenever flying
    // below `maxHeightM + 10 m` (prevents climbing into power lines or trees).
    for (const obs of airspaceObstacles) {
      if (altitudeM >= obs.maxHeightM + 10)
        continue
      const reqClear = obs.clearanceM ?? 14
      const clearance = distanceToNearestRing(pos, [obs.ring]) * metresPerUnit
      if (clearance < reqClear) {
        const out = outwardNormalFromRing(pos, obs.ring)
        pos = clampToField(add(pos, scale(out, (reqClear + 2 - clearance) / metresPerUnit)))
        pushed = true
      }
    }

    if (!pushed)
      break
  }

  return pos
}

/**
 * Prevent straight-line overflight across the herd when repositioning around
 * a corner or hazard.
 */
export function orbitOutsideMob(
  drone: Vec,
  target: Vec,
  middle: Vec,
  animals: Vec[],
  safeGroundM: number,
  metresPerUnit: number,
): Vec {
  if (animals.length === 0)
    return target

  const chordDist = distance(drone, target)
  if (chordDist < 1e-5)
    return target

  const safeGround = safeGroundM / metresPerUnit
  const cutsBody = distanceToSegment(middle, drone, target) < safeGround * 0.85
  let closeCount = 0
  if (!cutsBody) {
    for (const animal of animals) {
      if (distanceToSegment(animal, drone, target) < safeGround * 0.55) {
        closeCount++
        if (closeCount >= 3)
          break
      }
    }
  }
  if (!cutsBody && closeCount < 3)
    return target

  const fromMob = normalise(sub(drone, middle))
  if (fromMob.x === 0 && fromMob.y === 0)
    return target

  const leftTangent = vec(-fromMob.y, fromMob.x)
  const rightTangent = vec(fromMob.y, -fromMob.x)
  const toTarget = normalise(sub(target, drone))
  const tangent = dot(leftTangent, toTarget) >= dot(rightTangent, toTarget) ? leftTangent : rightTangent

  const rawRadius = animals.reduce((r, a) => Math.max(r, distance(a, middle)), 0)
  // Cap the orbit circle so widely scattered paddock formations do not lock
  // the aircraft 250 m away against the field boundary; per-animal CBF still
  // enforces strict standoff around every individual animal.
  const mobRadius = Math.min(rawRadius, safeGround * 2.2)
  const orbitR = Math.min(
    Math.max(distance(drone, middle), mobRadius + safeGround),
    mobRadius + safeGround * 1.4,
  )
  const arcTarget = add(middle, scale(normalise(add(scale(fromMob, orbitR), scale(tangent, chordDist))), orbitR))
  return clampToField(arcTarget)
}
