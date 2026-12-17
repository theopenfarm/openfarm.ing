/**
 * Quiet-detour RTH planning, wind-aware battery budgeting, and C2 heartbeat
 * watchdogs.
 *
 * A stock autopilot RTL flies straight back to the dock at high cruise speed,
 * which can roar directly across the top of a frightened herd. This module
 * plans a wide, quiet perimeter detour around both the mob and road exclusions
 * and triggers a calm handoff BEFORE critical-battery RTL can take over.
 */

import type { Ring, Vec } from './geometry'
import type { AirspaceObstacle } from './pilot'
import { windAtAltitudeMs } from './acoustics'
import {
  add,
  centroid,
  clamp,
  clampToField,
  distance,
  distanceToNearestRing,
  distanceToSegment,
  dot,
  length,
  normalise,
  outwardNormalFromRing,
  rotate,
  scale,
  segmentDistanceToRing,
  sub,
} from './geometry'

export interface QuietRthPlan {
  /** Waypoints in normalised field space from drone to dock, clear of mob & hazards. */
  waypoints: Vec[]
  /** Total detour path length in metres. */
  distanceM: number
  /** Recommended quiet transit speed in m/s. */
  cruiseSpeedMs: number
  /** Recommended quiet transit altitude AGL in metres. */
  altitudeM: number
  /** True if the straight line had to be detoured around the mob or a hazard. */
  detoured: boolean
}

export interface FailsafeInput {
  drone: Vec
  dock: Vec
  altitudeM: number
  animals: Vec[]
  exclusions: Ring[]
  airspaceObstacles?: AirspaceObstacle[]
  minStandoffM: number
  maxAltitudeM: number
  maxRetreatSpeedMs: number
  metresPerUnit: number
  /** Remaining battery percentage, 0..100. */
  batteryPercent: number
  /** Estimated battery burn per 100 m of calm flight (percentage points, default 1.6%). */
  burnPer100mPercent?: number
  /** Ambient wind velocity in m/s (direction wind blows toward). */
  windMs?: Vec
  /** Seconds since last valid ground-station / C2 heartbeat. */
  heartbeatAgeSeconds: number
}

export type FailsafeAction = 'continue' | 'hold_calm' | 'quiet_detour_rth'

export interface FailsafeAssessment {
  action: FailsafeAction
  reason: string
  /** Battery percentage required to fly the quiet detour plus reserve. */
  requiredReturnPercent: number
  rthPlan: QuietRthPlan
}

/**
 * Plan a quiet return-to-home path that skirts strictly outside the herd's
 * flight zone and road/exclusion polygons.
 */
export function planQuietDetourRth(
  drone: Vec,
  dock: Vec,
  animals: Vec[],
  exclusions: Ring[],
  minStandoffM: number,
  maxAltitudeM: number,
  maxRetreatSpeedMs: number,
  metresPerUnit: number,
  airspaceObstacles: AirspaceObstacle[] = [],
): QuietRthPlan {
  const cruiseSpeedMs = Number(clamp(maxRetreatSpeedMs, 1.5, 3.5).toFixed(2))
  const tallestObstacleM = airspaceObstacles.reduce((h, obs) => Math.max(h, obs.maxHeightM), 0)
  const altitudeM = Math.min(maxAltitudeM, Math.max(45, minStandoffM + 20, tallestObstacleM > 0 ? tallestObstacleM + 12 : 0))
  const lowAirspaceRings = airspaceObstacles
    .filter(obs => altitudeM < obs.maxHeightM + 10)
    .map(obs => obs.ring)
  const allHazards = lowAirspaceRings.length > 0 ? [...exclusions, ...lowAirspaceRings] : exclusions
  const directM = distance(drone, dock) * metresPerUnit

  if (animals.length === 0 && allHazards.length === 0) {
    return {
      waypoints: [drone, dock],
      distanceM: Number(directM.toFixed(1)),
      cruiseSpeedMs,
      altitudeM,
      detoured: false,
    }
  }

  const mobCenter = centroid(animals)
  const mobRadius = animals.reduce((r, a) => Math.max(r, distance(a, mobCenter)), 0)
  const avoidRadius = mobRadius + (Math.max(minStandoffM * 1.6, 55)) / metresPerUnit

  const hitsMob = animals.length > 0 && distanceToSegment(mobCenter, drone, dock) < avoidRadius
  const hitsHazard = allHazards.some(ring => segmentDistanceToRing(drone, dock, ring) * metresPerUnit < 15)

  if (!hitsMob && !hitsHazard) {
    return {
      waypoints: [drone, dock],
      distanceM: Number(directM.toFixed(1)),
      cruiseSpeedMs,
      altitudeM,
      detoured: false,
    }
  }

  // Pick left vs. right wide detour waypoint around the mob centroid that gives
  // maximum clearance from both the herd and all exclusion/airspace rings.
  const dir = normalise(sub(dock, drone))
  const left = rotate(dir, -Math.PI / 2)
  const right = rotate(dir, Math.PI / 2)
  const pivot = animals.length > 0 ? mobCenter : { x: (drone.x + dock.x) / 2, y: (drone.y + dock.y) / 2 }

  const buildArcPoint = (side: Vec): Vec => {
    let pt = clampToField(add(pivot, scale(side, avoidRadius * 1.15)))
    for (const ring of allHazards) {
      const gap = distanceToNearestRing(pt, [ring]) * metresPerUnit
      if (gap < 20) {
        const out = outwardNormalFromRing(pt, ring)
        pt = clampToField(add(pt, scale(out, (24 - gap) / metresPerUnit)))
      }
    }
    return pt
  }

  const candLeft = buildArcPoint(left)
  const candRight = buildArcPoint(right)

  const scoreDetour = (pt: Vec): number => {
    const mobClear = animals.length > 0
      ? Math.min(distanceToSegment(mobCenter, drone, pt), distanceToSegment(mobCenter, pt, dock)) * metresPerUnit
      : 200
    const hazClear = allHazards.length > 0
      ? Math.min(...allHazards.map(r => Math.min(segmentDistanceToRing(drone, pt, r), segmentDistanceToRing(pt, dock, r)))) * metresPerUnit
      : 200
    const pathLen = (distance(drone, pt) + distance(pt, dock)) * metresPerUnit
    return Math.min(mobClear, 120) + Math.min(hazClear, 80) * 1.5 - pathLen * 0.08
  }

  const detourPoint = scoreDetour(candLeft) >= scoreDetour(candRight) ? candLeft : candRight
  const waypoints = [drone, detourPoint, dock]
  const totalM = (distance(drone, detourPoint) + distance(detourPoint, dock)) * metresPerUnit

  return {
    waypoints,
    distanceM: Number(totalM.toFixed(1)),
    cruiseSpeedMs,
    altitudeM,
    detoured: true,
  }
}

/**
 * Evaluate C2 heartbeat and wind-adjusted quiet-detour battery reserve.
 */
export function assessFailsafe(input: FailsafeInput): FailsafeAssessment {
  const rthPlan = planQuietDetourRth(
    input.drone,
    input.dock,
    input.animals,
    input.exclusions,
    input.minStandoffM,
    input.maxAltitudeM,
    input.maxRetreatSpeedMs,
    input.metresPerUnit,
    input.airspaceObstacles ?? [],
  )

  const burnPer100m = input.burnPer100mPercent ?? 1.6
  // Integrate altitude-sheared headwind penalty leg by leg across the actual
  // detour path rather than approximating only the straight chord.
  const transitWind = windAtAltitudeMs(input.windMs, rthPlan.altitudeM)
  let legEnergyPercent = 0
  for (let i = 1; i < rthPlan.waypoints.length; i++) {
    const a = rthPlan.waypoints[i - 1]!
    const b = rthPlan.waypoints[i]!
    const legDistM = distance(a, b) * input.metresPerUnit
    const legDir = normalise(sub(b, a))
    const headwindMs = input.windMs ? Math.max(0, -dot(transitWind, legDir)) : 0
    const windFactor = 1 + clamp(headwindMs / Math.max(rthPlan.cruiseSpeedMs, 1), 0, 1.5) * 0.5
    legEnergyPercent += (legDistM / 100) * burnPer100m * windFactor
  }
  const climbReserve = Math.max(0, rthPlan.altitudeM - input.altitudeM) * 0.04
  const safetyReserve = 20 // Never let battery drop below 20%
  const requiredReturnPercent = Number((legEnergyPercent + climbReserve + safetyReserve).toFixed(1))

  if (input.heartbeatAgeSeconds > 15) {
    return {
      action: 'quiet_detour_rth',
      reason: `Control link lost for ${input.heartbeatAgeSeconds.toFixed(0)} s; executing quiet detour return to dock outside the flight zone.`,
      requiredReturnPercent,
      rthPlan,
    }
  }

  if (input.batteryPercent <= requiredReturnPercent + 5) {
    return {
      action: 'quiet_detour_rth',
      reason: `Battery at ${input.batteryPercent.toFixed(0)}% approaches quiet-detour return reserve (${requiredReturnPercent}%); initiating calm withdrawal before autopilot RTL.`,
      requiredReturnPercent,
      rthPlan,
    }
  }

  if (input.heartbeatAgeSeconds > 5) {
    return {
      action: 'hold_calm',
      reason: `Control link lag (${input.heartbeatAgeSeconds.toFixed(1)} s); holding quiet hover while awaiting heartbeat.`,
      requiredReturnPercent,
      rthPlan,
    }
  }

  return {
    action: 'continue',
    reason: 'Battery reserve and C2 heartbeat nominal.',
    requiredReturnPercent,
    rthPlan,
  }
}
