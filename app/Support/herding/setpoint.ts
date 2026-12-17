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
import type { AirspaceObstacle, PilotCommand } from './pilot'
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
  /** Current aircraft altitude AGL in metres. */
  currentAltitudeM: number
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

/**
 * Convert a `PilotCommand` into a regulatory-clamped local ENU flight setpoint.
 */
export function toFlightSetpoint(
  cmd: PilotCommand,
  envelope: Envelope,
  frame: LocalFrame,
  mobCentroid?: Vec,
): FlightSetpoint {
  const dt = Math.max(frame.tickSeconds, 1e-3)
  const origin = frame.origin ?? { x: 0.5, y: 0.5 }
  const clampedBy: string[] = []

  // 1. Hard regulatory altitude ceiling (<= 120 m AGL) and vertical rate cap
  //    MUST run before 3D airspace obstacle checks so obstacle clearance is
  //    evaluated against the true clamped altitude rather than an unclamped request.
  const maxAllowedAgl = Math.min(envelope.maxAltitudeM, OPEN_CATEGORY_MAX_AGL_M)
  let altAgl = cmd.altitudeM
  if (altAgl > maxAllowedAgl) {
    altAgl = maxAllowedAgl
    clampedBy.push('open_category_ceiling')
  }
  if (altAgl < envelope.minAltitudeM) {
    altAgl = envelope.minAltitudeM
    clampedBy.push('min_altitude_floor')
  }

  const rawVz = (altAgl - frame.currentAltitudeM) / dt
  const vz = clamp(rawVz, -envelope.maxDescentRateMs, envelope.maxClimbRateMs)
  if (Math.abs(rawVz - vz) > 1e-3) {
    altAgl = clamp(frame.currentAltitudeM + vz * dt, envelope.minAltitudeM, maxAllowedAgl)
    clampedBy.push('vertical_rate')
  }

  // 2. Hard geofence containment and 3D vertical airspace obstacle clearance.
  let pos = { ...cmd.moveTo }
  if (frame.airspaceObstacles) {
    for (const obs of frame.airspaceObstacles) {
      if (altAgl >= obs.maxHeightM + 10)
        continue
      const reqM = obs.clearanceM ?? 14
      const gapM = distanceToNearestRing(pos, [obs.ring]) * frame.metresPerUnit
      if (gapM < reqM) {
        const out = outwardNormalFromRing(pos, obs.ring)
        pos = add(pos, scale(out, (reqM + 2 - gapM) / frame.metresPerUnit))
        if (!clampedBy.includes('airspace_obstacle'))
          clampedBy.push('airspace_obstacle')
      }
    }
  }

  if (frame.geofence && frame.geofence.length >= 3 && !pointInRing(pos, frame.geofence)) {
    pos = projectInsideRing(pos, frame.geofence, 0.005)
    clampedBy.push('geofence')
  }

  // 3. Hard horizontal speed saturation.
  const deltaUnits = sub(pos, frame.currentDrone)
  const rawVelMs = scale(deltaUnits, frame.metresPerUnit / dt)
  const rawSpeedMs = length(rawVelMs)
  const maxSpeedMs = Math.max(envelope.maxRetreatSpeedMs, envelope.maxRepositionSpeedMs, envelope.maxApproachSpeedMs)
  let velUnitsPerSec = scale(deltaUnits, 1 / dt)
  if (rawSpeedMs > maxSpeedMs + 1e-4) {
    const capped = scale(normalise(rawVelMs), maxSpeedMs)
    velUnitsPerSec = scale(capped, 1 / frame.metresPerUnit)
    pos = {
      x: frame.currentDrone.x + velUnitsPerSec.x * dt,
      y: frame.currentDrone.y + velUnitsPerSec.y * dt,
    }
    clampedBy.push('horizontal_speed')
  }

  // Convert normalised field space (+x East, +y South) to local ENU (+x East, +y North).
  const eastM = (pos.x - origin.x) * frame.metresPerUnit
  const northM = -(pos.y - origin.y) * frame.metresPerUnit
  const velEastMs = velUnitsPerSec.x * frame.metresPerUnit
  const velNorthMs = -velUnitsPerSec.y * frame.metresPerUnit
  const groundMsl = frame.groundElevationM ?? 0

  // Point nose/gimbal calmly toward the mob centroid.
  let yawRad = 0
  if (mobCentroid) {
    const dEast = (mobCentroid.x - pos.x) * frame.metresPerUnit
    const dNorth = -(mobCentroid.y - pos.y) * frame.metresPerUnit
    if (Math.hypot(dEast, dNorth) > 1e-3)
      yawRad = Math.atan2(dEast, dNorth)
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
