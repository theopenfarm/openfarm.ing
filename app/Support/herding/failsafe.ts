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
  cross,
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
  /** Optional ambient air temperature in Celsius (derates LiPo reserve in cold weather < 10 C). */
  ambientTempC?: number
  /** Optional GNSS horizontal position accuracy (CEP/HDOP in metres). */
  gnssAccuracyM?: number
  /** Optional ESC / propulsion fault flag triggering immediate quiet detour RTH. */
  motorFault?: boolean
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

  const pushOutOfHazards = (raw: Vec): Vec => {
    let pt = clampToField(raw)
    for (const ring of allHazards) {
      const gap = distanceToNearestRing(pt, [ring]) * metresPerUnit
      if (gap < 20) {
        const out = outwardNormalFromRing(pt, ring)
        pt = clampToField(add(pt, scale(out, (24 - gap) / metresPerUnit)))
      }
    }
    return pt
  }

  const buildArcWaypoints = (side: Vec): Vec[] => {
    const mid = pushOutOfHazards(add(pivot, scale(side, avoidRadius * 1.18)))
    const clipsWithSingle = animals.length > 0 && (
      distanceToSegment(mobCenter, drone, mid) < avoidRadius * 0.96
      || distanceToSegment(mobCenter, mid, dock) < avoidRadius * 0.96
    )
    if (!clipsWithSingle)
      return [drone, mid, dock]

    // Wide mob directly between drone and dock: build a smooth 2-waypoint
    // tangent perimeter arc so NEITHER leg ever cuts inside `avoidRadius`.
    const entryDir = normalise(add(scale(side, 0.85), scale(dir, -0.52)))
    const exitDir = normalise(add(scale(side, 0.85), scale(dir, 0.52)))
    const entryPt = pushOutOfHazards(add(pivot, scale(entryDir, avoidRadius * 1.24)))
    const exitPt = pushOutOfHazards(add(pivot, scale(exitDir, avoidRadius * 1.24)))
    return [drone, entryPt, exitPt, dock]
  }

  const leftPath = buildArcWaypoints(left)
  const rightPath = buildArcWaypoints(right)

  const pathLengthM = (pts: Vec[]): number => {
    let sum = 0
    for (let i = 1; i < pts.length; i++)
      sum += distance(pts[i - 1]!, pts[i]!) * metresPerUnit
    return sum
  }

  const scorePath = (pts: Vec[]): number => {
    let mobClear = 200
    let hazClear = 200
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!
      const b = pts[i]!
      if (animals.length > 0)
        mobClear = Math.min(mobClear, distanceToSegment(mobCenter, a, b) * metresPerUnit)
      for (const r of allHazards)
        hazClear = Math.min(hazClear, segmentDistanceToRing(a, b, r) * metresPerUnit)
    }
    return Math.min(mobClear, 120) + Math.min(hazClear, 80) * 1.5 - pathLengthM(pts) * 0.08
  }

  const waypoints = scorePath(leftPath) >= scorePath(rightPath) ? leftPath : rightPath
  const totalM = pathLengthM(waypoints)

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
  const safeMetresPerUnit = Number.isFinite(input.metresPerUnit) && input.metresPerUnit > 0 ? input.metresPerUnit : 100
  const safeMinStandoff = Number.isFinite(input.minStandoffM) && input.minStandoffM >= 0 ? input.minStandoffM : 25
  const safeMaxAlt = Number.isFinite(input.maxAltitudeM) && input.maxAltitudeM > 0 ? input.maxAltitudeM : 120
  const safeMaxRetreat = Number.isFinite(input.maxRetreatSpeedMs) && input.maxRetreatSpeedMs > 0 ? input.maxRetreatSpeedMs : 3
  const safeDrone: Vec = {
    x: Number.isFinite(input.drone?.x) ? input.drone.x : 0.5,
    y: Number.isFinite(input.drone?.y) ? input.drone.y : 0.5,
  }
  const safeDock: Vec = {
    x: Number.isFinite(input.dock?.x) ? input.dock.x : 0.05,
    y: Number.isFinite(input.dock?.y) ? input.dock.y : 0.05,
  }

  const rthPlan = planQuietDetourRth(
    safeDrone,
    safeDock,
    input.animals,
    input.exclusions,
    safeMinStandoff,
    safeMaxAlt,
    safeMaxRetreat,
    safeMetresPerUnit,
    input.airspaceObstacles ?? [],
  )

  const inputsValid = Number.isFinite(input.drone?.x)
    && Number.isFinite(input.drone?.y)
    && Number.isFinite(input.dock?.x)
    && Number.isFinite(input.dock?.y)
    && Number.isFinite(input.altitudeM)
    && input.altitudeM >= 0
    && Number.isFinite(input.minStandoffM)
    && input.minStandoffM >= 0
    && Number.isFinite(input.maxAltitudeM)
    && input.maxAltitudeM > 0
    && Number.isFinite(input.maxRetreatSpeedMs)
    && input.maxRetreatSpeedMs > 0
    && Number.isFinite(input.metresPerUnit)
    && input.metresPerUnit > 0
    && Number.isFinite(input.batteryPercent)
    && input.batteryPercent >= 0
    && input.batteryPercent <= 100
    && Number.isFinite(input.heartbeatAgeSeconds)
    && input.heartbeatAgeSeconds >= 0
    && (input.burnPer100mPercent == null || (Number.isFinite(input.burnPer100mPercent) && input.burnPer100mPercent > 0))
    && (input.ambientTempC == null || Number.isFinite(input.ambientTempC))
    && (input.gnssAccuracyM == null || (Number.isFinite(input.gnssAccuracyM) && input.gnssAccuracyM >= 0))
    && (input.windMs == null || (Number.isFinite(input.windMs.x) && Number.isFinite(input.windMs.y)))

  if (!inputsValid) {
    return {
      action: 'quiet_detour_rth',
      reason: 'Non-finite or out-of-range telemetry (battery, altitude, burn rate, temperature, wind, C2 heartbeat, or GNSS); executing fail-closed quiet detour RTH.',
      requiredReturnPercent: 100,
      rthPlan,
    }
  }

  const burnPer100m = input.burnPer100mPercent ?? 1.6
  // Integrate altitude-sheared headwind AND crosswind crab drag leg by leg
  // across the actual detour path.
  const transitWind = windAtAltitudeMs(input.windMs, rthPlan.altitudeM)
  let legEnergyPercent = 0
  for (let i = 1; i < rthPlan.waypoints.length; i++) {
    const a = rthPlan.waypoints[i - 1]!
    const b = rthPlan.waypoints[i]!
    const legDistM = distance(a, b) * input.metresPerUnit
    const legDir = normalise(sub(b, a))
    const headwindMs = input.windMs ? Math.max(0, -dot(transitWind, legDir)) : 0
    const crosswindMs = input.windMs ? Math.abs(cross(transitWind, legDir)) : 0
    const windFactor = 1
      + clamp(headwindMs / Math.max(rthPlan.cruiseSpeedMs, 1), 0, 1.5) * 0.5
      + clamp(crosswindMs / Math.max(rthPlan.cruiseSpeedMs, 1), 0, 1.5) * 0.25
    legEnergyPercent += (legDistM / 100) * burnPer100m * windFactor
  }
  const climbReserve = Math.max(0, rthPlan.altitudeM - input.altitudeM) * 0.04
  // Cold-weather LiPo voltage-sag derating below 10 C (up to +15% extra reserve at -5 C).
  const coldReserveBonus = input.ambientTempC != null && input.ambientTempC < 10
    ? clamp((10 - input.ambientTempC) * 1.0, 0, 15)
    : 0
  const safetyReserve = 20 + coldReserveBonus
  const requiredReturnPercent = Number((legEnergyPercent + climbReserve + safetyReserve).toFixed(1))

  if (!Number.isFinite(requiredReturnPercent)) {
    return {
      action: 'quiet_detour_rth',
      reason: 'Computed quiet-detour return reserve is non-finite; executing fail-closed quiet detour RTH.',
      requiredReturnPercent: 100,
      rthPlan,
    }
  }

  if (input.motorFault) {
    return {
      action: 'quiet_detour_rth',
      reason: 'Propulsion / ESC fault reported; withdrawing calmly along quiet perimeter detour to dock.',
      requiredReturnPercent,
      rthPlan,
    }
  }

  if (input.gnssAccuracyM != null && input.gnssAccuracyM > 8.0) {
    return {
      action: 'quiet_detour_rth',
      reason: `GNSS horizontal accuracy degraded to ${input.gnssAccuracyM.toFixed(1)} m (> 8 m limit); returning quietly to dock.`,
      requiredReturnPercent,
      rthPlan,
    }
  }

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

  if (input.gnssAccuracyM != null && input.gnssAccuracyM > 3.5) {
    return {
      action: 'hold_calm',
      reason: `GNSS accuracy degraded (${input.gnssAccuracyM.toFixed(1)} m); holding quiet hover until lock tightens.`,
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
