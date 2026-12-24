/**
 * Geofenced local ENU / flight-stack offboard setpoint adapter.
 *
 * Bridges the pure normalised controller (`PilotCommand`) to physical local
 * East-North-Up (ENU) coordinates and velocity limits ready for ArduPilot or
 * PX4 offboard mode, enforcing hard EASA Open-category safety clamps:
 *  - Hard 120 m AGL ceiling (never exceeded regardless of controller request)
 *  - Hard geofence polygon containment
 *  - Horizontal velocity and climb/descent saturation
 *  - Audit trail of any hard clamp that intervened
 */

import type { Envelope } from './envelope'
import type { Ring, Vec } from './geometry'
import type { AirspaceObstacle, PilotCommand } from './pilot-types'
import { add, clamp, distanceToNearestRing, length, normalise, outwardNormalFromRing, pointInRing, projectInsideRing, scale, sub } from './geometry'

export interface LocalFrame {
  /** Metres per normalised field unit. */
  metresPerUnit: number
  /** Normalised origin point corresponding to local ENU (0, 0). */
  origin?: Vec
  /** Local ground elevation in metres MSL beneath the aircraft. */
  groundElevationM?: number
  /** Optional hard geofence polygon in normalised field space. */
  geofence?: Ring
  /** Optional 3D vertical airspace obstacles (power lines, tall trees, barns). */
  airspaceObstacles?: AirspaceObstacle[]
  /** Current aircraft normalised position (for velocity computation). */
  currentDrone: Vec
  /** Optional current horizontal velocity in m/s (+x East, +y South) for acceleration limiting. */
  currentVelMs?: Vec
  /** Current aircraft altitude AGL in metres. */
  currentAltitudeM: number
  /** Optional current nose/gimbal yaw in radians (0 = North, PI/2 = East) for smooth yaw-rate limiting. */
  currentYawRad?: number
  /** Loop period in seconds. */
  tickSeconds: number
}

export interface FlightSetpoint {
  /** Local East coordinate in metres from origin. */
  eastM: number
  /** Local North coordinate in metres from origin (inverted from SVG +y south). */
  northM: number
  /** Target height AGL in metres (hard-clamped <= 120 m). */
  altitudeAglM: number
  /** Target altitude MSL in metres (`groundElevationM + altitudeAglM`). */
  altitudeMslM: number
  /** Commanded East/North/Up velocities in m/s. */
  velEastMs: number
  velNorthMs: number
  velUpMs: number
  /** Camera/nose yaw toward the mob (radians, 0 = North, PI/2 = East). */
  yawRad: number
  /** Directional speaker payload command. */
  speakerActive: boolean
  speakerSpl1mDb: number
  /** Visual stealth lighting flags near livestock. */
  downwardLedsOff: boolean
  strobeSuppressed: boolean
  /** Names of any hard regulatory/geofence clamps that intervened. */
  clampedBy: string[]
}

/** EASA Open-category hard regulatory ceiling (metres AGL). */
export const OPEN_CATEGORY_MAX_AGL_M = 120
/** Maximum quiet nose/gimbal yaw rate (rad/s) to prevent rotor vortex spikes and tracker blur. */
export const MAX_QUIET_YAW_RATE_RAD_S = 0.55
/** Maximum straight-down near-hover descent speed (m/s) before BVI rotor slap becomes audible. */
export const MAX_HOVER_DESCENT_MS = 0.22

function wrapAngleRad(angle: number): number {
  let a = angle
  while (a > Math.PI)
    a -= Math.PI * 2
  while (a < -Math.PI)
    a += Math.PI * 2
  return a
}

/**
 * Convert a `PilotCommand` into a regulatory-clamped local ENU flight setpoint.
 */
export function toFlightSetpoint(
  cmd: PilotCommand,
  envelope: Envelope,
  frame: LocalFrame,
  mobCentroid?: Vec,
): FlightSetpoint {
  const dt = Number.isFinite(frame.tickSeconds) && frame.tickSeconds > 0 ? Math.max(frame.tickSeconds, 1e-3) : 0.1
  const metresPerUnit = Number.isFinite(frame.metresPerUnit) && frame.metresPerUnit > 0 ? frame.metresPerUnit : 100
  const origin: Vec = {
    x: Number.isFinite(frame.origin?.x) ? frame.origin!.x : 0.5,
    y: Number.isFinite(frame.origin?.y) ? frame.origin!.y : 0.5,
  }
  const currentDrone: Vec = {
    x: Number.isFinite(frame.currentDrone?.x) ? frame.currentDrone.x : origin.x,
    y: Number.isFinite(frame.currentDrone?.y) ? frame.currentDrone.y : origin.y,
  }
  const clampedBy: string[] = []

  // 1. Hard regulatory altitude ceiling (<= 120 m AGL) and vertical rate cap
  //    MUST run before 3D airspace obstacle checks so obstacle clearance is
  //    evaluated against the true clamped altitude rather than an unclamped request.
  const maxAllowedAgl = Math.min(
    Number.isFinite(envelope.maxAltitudeM) ? envelope.maxAltitudeM : OPEN_CATEGORY_MAX_AGL_M,
    OPEN_CATEGORY_MAX_AGL_M,
  )
  const minAllowedAgl = Number.isFinite(envelope.minAltitudeM) ? Math.min(envelope.minAltitudeM, maxAllowedAgl) : 15
  // Rate-limit vertical transitions against raw finite currentAltitudeM before clamping so takeoff/descent never commands an unthrottled vertical jump.
  const rawCurrentAlt = Number.isFinite(frame.currentAltitudeM)
    ? Math.max(0, frame.currentAltitudeM)
    : minAllowedAgl

  let altAgl = Number.isFinite(cmd.altitudeM) ? cmd.altitudeM : clamp(rawCurrentAlt, minAllowedAgl, maxAllowedAgl)
  if (!Number.isFinite(cmd.altitudeM)) {
    clampedBy.push('non_finite_altitude')
  }
  if (altAgl > maxAllowedAgl) {
    altAgl = maxAllowedAgl
    clampedBy.push('open_category_ceiling')
  }
  if (altAgl < minAllowedAgl) {
    altAgl = minAllowedAgl
    clampedBy.push('min_altitude_floor')
  }

  const rawVz = (altAgl - rawCurrentAlt) / dt
  let vz = clamp(rawVz, -envelope.maxDescentRateMs, envelope.maxClimbRateMs)
  if (Math.abs(rawVz - vz) > 1e-3) {
    const stepAlt = rawCurrentAlt + vz * dt
    const lowerBound = Math.min(rawCurrentAlt, minAllowedAgl)
    const upperBound = Math.max(rawCurrentAlt, maxAllowedAgl)
    altAgl = clamp(stepAlt, lowerBound, Math.min(upperBound, OPEN_CATEGORY_MAX_AGL_M))
    clampedBy.push('vertical_rate')
  }

  // 2. Hard geofence containment and 3D vertical airspace obstacle clearance.
  let pos: Vec = (Number.isFinite(cmd.moveTo?.x) && Number.isFinite(cmd.moveTo?.y))
    ? { x: cmd.moveTo.x, y: cmd.moveTo.y }
    : { ...currentDrone }
  if (!Number.isFinite(cmd.moveTo?.x) || !Number.isFinite(cmd.moveTo?.y)) {
    clampedBy.push('non_finite_position')
  }

  const enforceSpatialBounds = (target: Vec): { pos: Vec, clamped: boolean } => {
    let p = { ...target }
    let didClamp = false
    if (frame.airspaceObstacles) {
      for (const obs of frame.airspaceObstacles) {
        if (altAgl >= obs.maxHeightM + 10)
          continue
        const reqM = obs.clearanceM ?? 14
        const gapM = distanceToNearestRing(p, [obs.ring]) * metresPerUnit
        if (gapM < reqM) {
          const out = outwardNormalFromRing(p, obs.ring)
          p = add(p, scale(out, (reqM + 2 - gapM) / metresPerUnit))
          didClamp = true
          if (!clampedBy.includes('airspace_obstacle'))
            clampedBy.push('airspace_obstacle')
        }
      }
    }

    if (frame.geofence && frame.geofence.length >= 3 && !pointInRing(p, frame.geofence)) {
      p = projectInsideRing(p, frame.geofence, 0.005)
      didClamp = true
      if (!clampedBy.includes('geofence'))
        clampedBy.push('geofence')

      // If geofence projection pushed `p` back inside a 3D obstacle clearance
      // cylinder, prefer climbing vertically clear above the obstacle while
      // respecting both vertical rate and EASA 120 m AGL limits.
      if (frame.airspaceObstacles) {
        for (const obs of frame.airspaceObstacles) {
          const reqM = obs.clearanceM ?? 14
          if (altAgl < obs.maxHeightM + 10 && distanceToNearestRing(p, [obs.ring]) * metresPerUnit < reqM) {
            const climbTarget = Math.min(maxAllowedAgl, obs.maxHeightM + 10)
            const escapeVz = clamp((climbTarget - rawCurrentAlt) / dt, 0, envelope.maxClimbRateMs)
            const lowerBound = Math.min(rawCurrentAlt, minAllowedAgl)
            altAgl = clamp(rawCurrentAlt + escapeVz * dt, lowerBound, maxAllowedAgl)
            vz = (altAgl - rawCurrentAlt) / dt
            if (!clampedBy.includes('airspace_climb_escape'))
              clampedBy.push('airspace_climb_escape')
          }
        }
      }
    }
    return { pos: p, clamped: didClamp }
  }

  pos = enforceSpatialBounds(pos).pos

  // 3. Hard horizontal speed & acceleration saturation.
  const deltaUnits = sub(pos, currentDrone)
  let rawVelMs = scale(deltaUnits, metresPerUnit / dt)
  const maxSpeedMs = Math.max(envelope.maxRetreatSpeedMs, envelope.maxRepositionSpeedMs, envelope.maxApproachSpeedMs)
  if (length(rawVelMs) > maxSpeedMs + 1e-4) {
    rawVelMs = scale(normalise(rawVelMs), maxSpeedMs)
    clampedBy.push('horizontal_speed')
  }

  if (frame.currentVelMs && Number.isFinite(frame.currentVelMs.x) && Number.isFinite(frame.currentVelMs.y)) {
    const dvMs = sub(rawVelMs, frame.currentVelMs)
    const maxDvMs = envelope.maxAccelMs2 * dt
    if (length(dvMs) > maxDvMs + 1e-4) {
      rawVelMs = add(frame.currentVelMs, scale(normalise(dvMs), maxDvMs))
      clampedBy.push('horizontal_accel')
    }
  }

  let velUnitsPerSec = scale(rawVelMs, 1 / metresPerUnit)
  pos = {
    x: currentDrone.x + velUnitsPerSec.x * dt,
    y: currentDrone.y + velUnitsPerSec.y * dt,
  }

  // Re-enforce geofence & 3D airspace obstacle clearance AFTER acceleration saturation so
  // momentum cannot carry the aircraft outside the geofence or into an obstacle cylinder.
  const postAccel = enforceSpatialBounds(pos)
  if (postAccel.clamped) {
    pos = postAccel.pos
    velUnitsPerSec = scale(sub(pos, currentDrone), 1 / dt)
    rawVelMs = scale(velUnitsPerSec, metresPerUnit)
  }

  // 4. BVI (Blade-Vortex Interaction) quiet descent guard: when near-hover
  //    horizontal airspeed is low (< 0.6 m/s), cap vertical descent at 0.45 m/s
  //    so the airframe never drops through its own rotor wash and slaps the herd.
  if (vz < -MAX_HOVER_DESCENT_MS - 1e-3 && length(rawVelMs) < 0.6) {
    vz = -MAX_HOVER_DESCENT_MS
    const lowerBound = Math.min(rawCurrentAlt, minAllowedAgl)
    altAgl = clamp(rawCurrentAlt + vz * dt, lowerBound, maxAllowedAgl)
    clampedBy.push('bvi_descent_cap')
  }

  // Convert normalised field space (+x East, +y South) to local ENU (+x East, +y North).
  const eastM = (pos.x - origin.x) * metresPerUnit
  const northM = -(pos.y - origin.y) * metresPerUnit
  const velEastMs = velUnitsPerSec.x * metresPerUnit
  const velNorthMs = -velUnitsPerSec.y * metresPerUnit
  const groundMsl = Number.isFinite(frame.groundElevationM) ? frame.groundElevationM! : 0

  // Point nose/gimbal calmly toward the mob centroid with optional smooth yaw-rate limit.
  let yawRad = Number.isFinite(frame.currentYawRad) ? frame.currentYawRad! : 0
  if (mobCentroid && Number.isFinite(mobCentroid.x) && Number.isFinite(mobCentroid.y)) {
    const dEast = (mobCentroid.x - pos.x) * metresPerUnit
    const dNorth = -(mobCentroid.y - pos.y) * metresPerUnit
    if (Math.hypot(dEast, dNorth) > 1e-3) {
      const targetYaw = Math.atan2(dEast, dNorth)
      if (frame.currentYawRad != null && Number.isFinite(frame.currentYawRad)) {
        const diff = wrapAngleRad(targetYaw - frame.currentYawRad)
        const maxYawStep = MAX_QUIET_YAW_RATE_RAD_S * dt
        if (Math.abs(diff) > maxYawStep + 1e-4) {
          yawRad = wrapAngleRad(frame.currentYawRad + Math.sign(diff) * maxYawStep)
          clampedBy.push('yaw_rate')
        }
        else {
          yawRad = targetYaw
        }
      }
      else {
        yawRad = targetYaw
      }
    }
  }

  return {
    eastM: Number(eastM.toFixed(2)),
    northM: Number(northM.toFixed(2)),
    altitudeAglM: Number(altAgl.toFixed(2)),
    altitudeMslM: Number((groundMsl + altAgl).toFixed(2)),
    velEastMs: Number(velEastMs.toFixed(2)),
    velNorthMs: Number(velNorthMs.toFixed(2)),
    velUpMs: Number(vz.toFixed(2)),
    yawRad: Number(yawRad.toFixed(3)),
    speakerActive: cmd.speaker.active,
    speakerSpl1mDb: cmd.speaker.spl1mDb,
    downwardLedsOff: cmd.visualStealth.downwardLedsOff,
    strobeSuppressed: cmd.visualStealth.strobeSuppressed,
    clampedBy,
  }
}
