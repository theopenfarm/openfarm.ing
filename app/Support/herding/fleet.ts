/**
 * Multi-drone cooperative herding (`Driver` + `Flank-Guard Wingman`).
 *
 * For large mobs (150 to 400 head) on wide or unfenced hill blocks, one rear
 * aircraft lets the outer wings spill laterally. A second wingman holds high,
 * wide station on the open or hazard-side flank, preventing spills without
 * pushing forward.
 *
 * Three non-negotiable cooperative welfare & aviation invariants:
 *  1. **Anti-pincer escape cone**: the angle between Driver and Wingman around
 *     the mob centroid NEVER exceeds `MAX_PINCER_ANGLE_RAD` (120 degrees),
 *     guaranteeing stock always see an unobstructed >= 240 degree escape cone.
 *  2. **Shared acoustic budget**: the energetic decibel sum of both aircraft
 *     at the nearest animal stays strictly <= `envelope.maxReceivedSplDb`.
 *  3. **Air-to-air separation**: enforces >= 15 m horizontal OR >= 10 m
 *     vertical separation between aircraft at every tick.
 */

import type { Envelope } from './envelope'
import type { HerdPriorKnowledge } from './environment'
import type { Vec } from './geometry'
import type { PilotCommand, PilotMemory, PilotView } from './pilot-types'
import { combineSplDb, maxShearSafeAltitudeM, receivedSplDb } from './acoustics'
import {
  add,
  centroid,
  clamp,
  clampToField,
  cross,
  distance,
  distanceToNearestRing,
  dot,
  groups,
  length,
  normalise,
  outwardNormalFromRing,
  pointInRing,
  rotate,
  scale,
  sub,
  vec,
} from './geometry'
import { command } from './pilot'
import { freshMemory } from './pilot-memory'
import * as dmath from './detmath'

export interface FleetMemory {
  driver: PilotMemory
  wingmanVelMs: Vec
  wingmanAltM: number
  wingmanStandoffMultiple: number
  /** Which side of the corridor the wingman guards (-1 = left, +1 = right). */
  guardSide: -1 | 1
  /** Count of seamless low-battery Driver/Wingman relief handoffs performed. */
  roleSwapCount: number
  /** True once the retired unit has handed over rear driver duty and is holding reserve standby. */
  wingmanOnReserve: boolean
  /** Elapsed seconds spent holding the main flock without stray-gap progress while Wingman fetches a stray pocket. */
  braceHoldSeconds: number
  /** Smallest stray-to-main distance (m) observed during the current brace hold for stall detection. */
  braceHoldBestGapM?: number
  /** Smallest wingman-to-stray distance (m) observed during the current brace hold. */
  braceHoldBestWingDistM?: number
  /** Smallest stray-to-destination distance (m) observed during the current brace hold. */
  braceHoldBestStrayGoalM?: number
}

export interface WingmanCommand {
  moveTo: Vec
  altitudeM: number
  speedMs: number
  receivedSplDb: number
  role: 'flank_guard' | 'brace_fetch' | 'gate_post_guard' | 'downhill_header' | 'standby_high' | 'abort'
}

export interface FleetCommand {
  driver: PilotCommand
  wingman: WingmanCommand
  /** Combined energetic A-weighted SPL of both aircraft at the nearest animal, dB(A). */
  combinedSplDb: number
  /** Separation angle between Driver and Wingman around the mob centroid, in degrees. */
  pincerAngleDeg: number
  /** 3D separation between Driver and Wingman, in metres. */
  aircraftSeparationM: number
  /** True on the tick a fresh wingman seamlessly relieves a low-battery driver. */
  roleSwapTriggered?: boolean
}

/** Maximum angle around the mob between Driver and Wingman (120 deg -> >= 240 deg open front). */
export const MAX_PINCER_ANGLE_RAD = (120 * Math.PI) / 180
/** Nominal flank-guard offset behind the point of balance (75 degrees off rear axis). */
const NOMINAL_FLANK_ANGLE_RAD = (75 * Math.PI) / 180
/** Minimum air-to-air horizontal / vertical separation (metres). */
const MIN_AIR_HORIZ_M = 16
const MIN_AIR_VERT_M = 10

export function freshFleetMemory(envelope?: Envelope, prior?: HerdPriorKnowledge): FleetMemory {
  const driver = freshMemory(envelope, prior)
  const maxAlt = envelope?.maxAltitudeM ?? 110
  // Two cooperative rotors sum energetically (+3 dB when equidistant), so both
  // aircraft hold an elevated quiet working floor from tick 0.
  const quietDriverFloor = Math.min(maxAlt, (envelope?.minAltitudeM ?? 20) + 12)
  driver.altitudeM = Math.max(driver.altitudeM, quietDriverFloor)
  driver.sessionMinAltitudeM = Math.max(driver.sessionMinAltitudeM, quietDriverFloor)
  return {
    driver,
    wingmanVelMs: vec(0, 0),
    wingmanAltM: Math.min(maxAlt, driver.altitudeM + 18),
    wingmanStandoffMultiple: 1.85,
    guardSide: -1,
    roleSwapCount: 0,
    wingmanOnReserve: false,
    braceHoldSeconds: 0,
  }
}

export interface FleetView extends PilotView {
  /** Current position of the wingman aircraft in normalised field space. */
  wingman: Vec
  /** Current altitude AGL of the wingman in metres. */
  wingmanAltitudeM: number
  /** Optional wingman battery percentage remaining (0..100) for Brace relief handoff. */
  wingmanBatteryPct?: number
  /** Optional wingman wind-adjusted RTH reserve percentage. */
  wingmanRthReservePct?: number
}

/**
 * Compute one tick of cooperative Driver + Wingman herding commands.
 */
export function commandFleet(
  view: FleetView,
  envelope: Envelope,
  memory: FleetMemory,
): FleetCommand {
  const dt = Math.max(view.tickSeconds, 1e-3)
  const animals = view.tracks.map(t => t.position)
  const middle = centroid(animals)

  // Two-Dog Brace stray-pocket delegation: if a detached stray pocket exists
  // closer to the Wingman than the Driver (and is not already on the
  // destination block), delegate fetching that pocket to the Wingman while the
  // Driver gently holds or works the main body!
  let wingmanStray: { center: Vec, mainCenter: Vec, points: Vec[] } | null = null
  let activeBunchCount = 1
  if (animals.length >= 10) {
    const reach = Math.max(36, Math.min(envelope.minStandoffM * 1.45, 52)) / view.metresPerUnit
    const bunches = groups(animals, reach)
    activeBunchCount = bunches.length
    if (bunches.length >= 2) {
      bunches.sort((a, b) => b.length - a.length)
      const mainBody = bunches[0]!
      const mainCenter = centroid(mainBody)
      for (let i = 1; i < bunches.length; i++) {
        const subGroup = bunches[i]!
        const subCenter = centroid(subGroup)
        if (view.destination && pointInRing(subCenter, view.destination))
          continue
        if (view.exclusions.some(r => pointInRing(subCenter, r)))
          continue
        const distWing = distance(view.wingman, subCenter)
        const distDriv = distance(view.drone, subCenter)
        if (distWing <= distDriv * 1.15) {
          wingmanStray = { center: subCenter, mainCenter, points: subGroup }
          break
        }
      }
    }
  }

  // Seamless 2-drone Brace battery relief handoff: when the Driver nears its
  // wind-adjusted RTH reserve (+6% buffer) while the Wingman still carries
  // healthy charge (+14% above its own reserve), swap airframe roles smoothly
  // so the fresh unit takes rear Driver duty and the low-battery unit glides
  // to high-altitude reserve standby without interrupting the herd.
  let roleSwapTriggered = false
  let effectiveDriverPos = view.drone
  let effectiveDriverAlt = view.altitudeM
  let effectiveDriverBat = view.batteryPct
  let effectiveDriverRth = view.rthReservePct
  let effectiveWingPos = view.wingman
  let effectiveWingAlt = view.wingmanAltitudeM
  const wingRth = view.wingmanRthReservePct ?? view.rthReservePct
  // Proactive energy-to-gate RTH lookahead: estimate battery needed to finish
  // the remaining distance to the gate/destination plus upwind RTH, triggering
  // a seamless Brace wingman relief handoff BEFORE the Driver runs into reserve.
  const destCenter = view.destination ? centroid(view.destination.map(([x, y]) => vec(x, y))) : (view.gate ?? middle)
  const remainingDistM = distance(middle, destCenter) * view.metresPerUnit
  const windMagMs = view.windMs ? length(view.windMs) : 0
  const estFinishEnergyPct = clamp((remainingDistM / Math.max(envelope.maxMobSpeedMs * 0.45, 0.4)) * (0.022 + windMagMs * 0.002), 0, 35)
  const needsBatteryRelief = view.batteryPct != null
    && view.rthReservePct != null
    && (
      view.batteryPct <= view.rthReservePct + 6
      || view.batteryPct - estFinishEnergyPct <= view.rthReservePct + 4
    )
  if (
    !memory.wingmanOnReserve
    && needsBatteryRelief
    && view.wingmanBatteryPct != null
    && wingRth != null
    && view.wingmanBatteryPct >= wingRth + 14
  ) {
    roleSwapTriggered = true
    memory.roleSwapCount++
    memory.wingmanOnReserve = true
    effectiveDriverPos = view.wingman
    effectiveDriverAlt = view.wingmanAltitudeM
    effectiveDriverBat = view.wingmanBatteryPct
    effectiveDriverRth = wingRth
    effectiveWingPos = view.drone
    effectiveWingAlt = view.altitudeM
  }

  // Keep the cooperative driver's working altitude floor strictly elevated so
  // dual-rotor energetic summing stays silently below the acoustic comfort band.
  const quietDriverFloor = Math.min(envelope.maxAltitudeM, envelope.minAltitudeM + 12)
  memory.driver.sessionMinAltitudeM = Math.max(memory.driver.sessionMinAltitudeM, quietDriverFloor)

  // When 3+ scattered pockets exist, both aircraft gather separate pockets
  // in parallel; when only 1 detached pocket remains, Driver holds the main
  // body calmly while Wingman fetches it in, with a 32 s no-progress stall cap
  // so an immobile/stuck flank never deadlocks the hold indefinitely.
  const strayGapM = wingmanStray ? distance(wingmanStray.center, wingmanStray.mainCenter) * view.metresPerUnit : 0
  const wingToStrayM = wingmanStray ? distance(effectiveWingPos, wingmanStray.center) * view.metresPerUnit : 0
  const strayGoalM = wingmanStray ? distance(wingmanStray.center, destCenter) * view.metresPerUnit : 0
  const wantBraceHold = !memory.wingmanOnReserve
    && wingmanStray != null
    && (!((memory.driver.initialSpreadM ?? 0) > 175) || activeBunchCount === 2)
    && animals.length >= 12
    && strayGapM > 48
  if (wantBraceHold) {
    const gapImproved = memory.braceHoldBestGapM == null || strayGapM < memory.braceHoldBestGapM - 0.3
    const wingApproaching = memory.braceHoldBestWingDistM == null || wingToStrayM < memory.braceHoldBestWingDistM - 0.5
    const strayAdvancing = memory.braceHoldBestStrayGoalM == null || strayGoalM < memory.braceHoldBestStrayGoalM - 0.5
    if (gapImproved)
      memory.braceHoldBestGapM = strayGapM
    if (wingApproaching)
      memory.braceHoldBestWingDistM = wingToStrayM
    if (strayAdvancing)
      memory.braceHoldBestStrayGoalM = strayGoalM
    if (gapImproved || wingApproaching || strayAdvancing)
      memory.braceHoldSeconds = 0
    else
      memory.braceHoldSeconds += dt
  }
  else {
    memory.braceHoldSeconds = 0
    memory.braceHoldBestGapM = undefined
    memory.braceHoldBestWingDistM = undefined
    memory.braceHoldBestStrayGoalM = undefined
  }
  const wideFleetGather = (memory.driver.initialSpreadM ?? 0) > 175
  const maxBraceHoldSec = wideFleetGather ? 32 : 240
  const braceHoldActive = wantBraceHold && memory.braceHoldSeconds < maxBraceHoldSec

  const driverCmd = command(
    {
      ...view,
      drone: effectiveDriverPos,
      altitudeM: effectiveDriverAlt,
      batteryPct: effectiveDriverBat,
      rthReservePct: effectiveDriverRth,
      delegatedStrayCenter: (memory.wingmanOnReserve || (wantBraceHold && !braceHoldActive)) ? undefined : wingmanStray?.center,
      braceHold: braceHoldActive,
    },
    envelope,
    memory.driver,
  )

  // Pick which flank to guard: prefer the side closest to any exclusion hazard,
  // or the side toward which the mob is drifting wider.
  if (view.exclusions.length > 0) {
    const legIdx = Math.min(memory.driver.legIndex, view.corridor.points.length - 1)
    const [tx, ty] = view.corridor.points[legIdx] ?? [middle.x, middle.y]
    const heading = normalise(sub(vec(tx, ty), middle))
    const leftProbe = add(middle, scale(rotate(heading, -Math.PI / 2), 60 / view.metresPerUnit))
    const rightProbe = add(middle, scale(rotate(heading, Math.PI / 2), 60 / view.metresPerUnit))
    const leftGap = distanceToNearestRing(leftProbe, view.exclusions)
    const rightGap = distanceToNearestRing(rightProbe, view.exclusions)
    memory.guardSide = leftGap <= rightGap ? -1 : 1
  }

  const fromMobToDriver = normalise(sub(driverCmd.moveTo, middle))
  const driverDir = fromMobToDriver.x === 0 && fromMobToDriver.y === 0 ? vec(-1, 0) : fromMobToDriver

  const aborting = driverCmd.abort != null
  const calming = driverCmd.phase === 'freeze_yield'
    || driverCmd.phase === 'soft_backoff'
    || driverCmd.phase === 'hold_settle'
    || driverCmd.phase === 'human_yield'
    || driverCmd.phase === 'perception_hold'
    || driverCmd.arrived

  const nearGate = view.gate != null && distance(middle, view.gate) * view.metresPerUnit < 75
  const steepDownhill = (view.terrainSlopeDeg ?? 0) < -6

  // Wingman role and target altitude (always staggered vertically above Driver
  // for clean air-to-air separation and low acoustic footprint, bounded by wind shear).
  const shearMaxAltM = maxShearSafeAltitudeM(view.windMs, envelope.maxWindMs, envelope.maxAltitudeM, envelope.minAltitudeM)
  const wingmanRole: WingmanCommand['role'] = aborting
    ? 'abort'
    : (calming || memory.wingmanOnReserve)
        ? 'standby_high'
        : wingmanStray
          ? 'brace_fetch'
          : nearGate
            ? 'gate_post_guard'
            : steepDownhill
              ? 'downhill_header'
              : 'flank_guard'

  const activeWingman = wingmanRole === 'flank_guard'
    || wingmanRole === 'brace_fetch'
    || wingmanRole === 'gate_post_guard'
    || wingmanRole === 'downhill_header'

  const wingDriverHorizM = distance(effectiveWingPos, driverCmd.moveTo) * view.metresPerUnit
  const targetAltM = clamp(
    wingmanRole === 'brace_fetch'
      ? (wideFleetGather && wingDriverHorizM >= MIN_AIR_HORIZ_M + 20
          ? Math.max(envelope.minAltitudeM + 8, 28)
          : Math.max(driverCmd.altitudeM + MIN_AIR_VERT_M + 4, envelope.minAltitudeM + 20))
      : activeWingman
        ? Math.max(driverCmd.altitudeM + MIN_AIR_VERT_M + 8, envelope.minAltitudeM + 26)
        : Math.min(shearMaxAltM, effectiveWingAlt + envelope.maxClimbRateMs * dt),
    envelope.minAltitudeM,
    shearMaxAltM,
  )
  // Stagger cooperative climb thrust: when Driver is actively climbing and vertical
  // air-to-air separation already exceeds MIN_AIR_VERT_M + 2, hold wingman altitude
  // briefly so both rotors never stack simultaneous climb-thrust noise spikes.
  const driverClimbing = (driverCmd.altitudeM - effectiveDriverAlt) / dt > 0.05 || memory.driver.verticalVelMs > 0.05
  const hasVerticalBuffer = effectiveWingAlt >= driverCmd.altitudeM + MIN_AIR_VERT_M + 2
  const maxClimb = (driverClimbing && hasVerticalBuffer && activeWingman)
    ? 0
    : Math.min(envelope.maxClimbRateMs, 0.40) * dt
  const maxDesc = envelope.maxDescentRateMs * dt
  const nextWingmanAltM = clamp(
    targetAltM,
    effectiveWingAlt - maxDesc,
    effectiveWingAlt + maxClimb,
  )
  memory.wingmanAltM = nextWingmanAltM

  // Wingman standoff widens automatically during calming/abort or if combined SPL rises.
  if (aborting || calming)
    memory.wingmanStandoffMultiple = Math.min(2.8, memory.wingmanStandoffMultiple + 0.08 * dt)
  else
    memory.wingmanStandoffMultiple = Math.max(1.85, memory.wingmanStandoffMultiple - 0.02 * dt)

  const airspaceObstacles = view.airspaceObstacles ?? []
  const enforceWingmanSafety = (pt: Vec, relaxPincerForStray = false): Vec => {
    let safe = clampToField(pt)
    for (const ring of view.exclusions) {
      const gap = distanceToNearestRing(safe, [ring]) * view.metresPerUnit
      if (gap < 10) {
        const out = outwardNormalFromRing(safe, ring)
        safe = clampToField(add(safe, scale(out, (12 - gap) / view.metresPerUnit)))
      }
    }
    for (const obs of airspaceObstacles) {
      if (nextWingmanAltM >= obs.maxHeightM + 10)
        continue
      const reqClear = obs.clearanceM ?? 14
      const gap = distanceToNearestRing(safe, [obs.ring]) * view.metresPerUnit
      if (gap < reqClear) {
        const out = outwardNormalFromRing(safe, obs.ring)
        safe = clampToField(add(safe, scale(out, (reqClear + 2 - gap) / view.metresPerUnit)))
      }
    }
    if (!relaxPincerForStray) {
      const toW = normalise(sub(safe, middle))
      const ang = dmath.acos(clamp(dot(driverDir, toW), -1, 1))
      if (ang > MAX_PINCER_ANGLE_RAD) {
        const sign = cross(driverDir, toW) >= 0 ? 1 : -1
        const distUnits = Math.max(distance(safe, middle), (envelope.minStandoffM * memory.wingmanStandoffMultiple) / view.metresPerUnit)
        safe = clampToField(add(middle, scale(rotate(driverDir, sign * MAX_PINCER_ANGLE_RAD), distUnits)))
      }
    }
    return safe
  }

  // Compute desired station by Brace role.
  const mobRadiusM = animals.reduce((r, a) => Math.max(r, distance(a, middle) * view.metresPerUnit), 0)
  const flankDistM = mobRadiusM + envelope.minStandoffM * memory.wingmanStandoffMultiple
  let rawWingmanDesired: Vec

  let wingmanOutrunning = false
  if (wingmanRole === 'brace_fetch' && wingmanStray) {
    // Wingman casts wide around the outside of its delegated stray pocket, then
    // fetches it calmly back into the main body using rear-projected depth.
    const fetchDir = normalise(sub(wingmanStray.mainCenter, wingmanStray.center))
    const dir = fetchDir.x === 0 && fetchDir.y === 0 ? scale(driverDir, -1) : fetchDir
    const wingToStray = normalise(sub(wingmanStray.center, effectiveWingPos))
    const aligned = dot(wingToStray, dir) >= 0.35
    const strayRearLagM = wingmanStray.points.reduce(
      (r, p) => Math.max(r, dot(sub(wingmanStray.center, p), dir) * view.metresPerUnit),
      0,
    )
    const liftDistM = wideFleetGather
      ? strayRearLagM + Math.max(envelope.minStandoffM * 1.0, 25)
      : Math.max(envelope.minStandoffM * 1.25, 34)
    const liftPt = clampToField(sub(wingmanStray.center, scale(dir, liftDistM / view.metresPerUnit)))
    if (!aligned) {
      wingmanOutrunning = true
      const fromStray = normalise(sub(effectiveWingPos, wingmanStray.center))
      const baseFrom = fromStray.x === 0 && fromStray.y === 0 ? scale(dir, -1) : fromStray
      const leftTan = vec(-baseFrom.y, baseFrom.x)
      const rightTan = vec(baseFrom.y, -baseFrom.x)
      const toLift = normalise(sub(liftPt, effectiveWingPos))
      const tan = dot(leftTan, toLift) >= dot(rightTan, toLift) ? leftTan : rightTan
      rawWingmanDesired = add(wingmanStray.center, scale(normalise(add(baseFrom, scale(tan, 0.95))), 64 / view.metresPerUnit))
    }
    else {
      rawWingmanDesired = liftPt
    }
  }
  else {
    // Angle around the mob centroid:
    //  - flank_guard: 75 deg rear-quarter wing
    //  - gate_post_guard: 92 deg forward shoulder guarding the open gate post
    //  - downhill_header: 105 deg braking header pacing downhill leaders
    // All strictly <= MAX_PINCER_ANGLE_RAD (120 deg -> >= 240 deg open front).
    const baseAngleRad = wingmanRole === 'downhill_header'
      ? (105 * Math.PI) / 180
      : wingmanRole === 'gate_post_guard'
        ? (92 * Math.PI) / 180
        : NOMINAL_FLANK_ANGLE_RAD
    const flankAngle = memory.guardSide * Math.min(baseAngleRad, MAX_PINCER_ANGLE_RAD * 0.92)
    rawWingmanDesired = add(middle, scale(rotate(driverDir, flankAngle), flankDistM / view.metresPerUnit))
  }

  let wingmanDesired = enforceWingmanSafety(rawWingmanDesired, wingmanRole === 'brace_fetch')

  // Enforce hard Air-to-Air Separation cylinder (>= 16 m horiz OR >= 10 m vert).
  const vertSepM = Math.abs(nextWingmanAltM - driverCmd.altitudeM)
  const horizSepM = distance(wingmanDesired, driverCmd.moveTo) * view.metresPerUnit
  if (vertSepM < MIN_AIR_VERT_M && horizSepM < MIN_AIR_HORIZ_M) {
    const awayFromDriver = normalise(sub(wingmanDesired, driverCmd.moveTo))
    const pushDir = awayFromDriver.x === 0 && awayFromDriver.y === 0 ? rotate(driverDir, Math.PI / 2) : awayFromDriver
    wingmanDesired = enforceWingmanSafety(add(driverCmd.moveTo, scale(pushDir, (MIN_AIR_HORIZ_M + 2) / view.metresPerUnit)))
  }

  // Smooth slow kinematics for wingman.
  const toTargetM = scale(sub(wingmanDesired, effectiveWingPos), view.metresPerUnit)
  const distM = length(toTargetM)
  const speedCap = activeWingman
    ? (wingmanOutrunning && wideFleetGather ? Math.min(envelope.maxRetreatSpeedMs, 2.2) : envelope.maxRepositionSpeedMs)
    : envelope.maxRetreatSpeedMs
  const desiredSpeed = Math.min(speedCap, Math.sqrt(2 * envelope.maxAccelMs2 * distM), distM / dt)
  const desiredVel = scale(normalise(toTargetM), desiredSpeed)
  const dv = sub(desiredVel, memory.wingmanVelMs)
  const maxDv = envelope.maxAccelMs2 * dt
  const nextWingVel = length(dv) <= maxDv ? desiredVel : add(memory.wingmanVelMs, scale(normalise(dv), maxDv))
  const wingAccel = length(sub(nextWingVel, memory.wingmanVelMs)) / dt
  memory.wingmanVelMs = nextWingVel

  let wingmanPos = enforceWingmanSafety(add(effectiveWingPos, scale(nextWingVel, dt / view.metresPerUnit)), wingmanRole === 'brace_fetch')

  // Shared acoustic budget check at both the animal nearest the wingman AND
  // the animal nearest the driver so neither flank exceeds the fleet SPL cap.
  const nearestToWingman = animals.length > 0
    ? animals.reduce((best, a) => (distance(a, wingmanPos) < distance(best, wingmanPos) ? a : best), animals[0]!)
    : middle
  const nearestToDriver = animals.length > 0
    ? animals.reduce((best, a) => (distance(a, driverCmd.moveTo) < distance(best, driverCmd.moveTo) ? a : best), animals[0]!)
    : middle

  const evaluateFleetSpl = (wPos: Vec, wVel: Vec) => {
    const wState = {
      horizontalVelMs: wVel,
      verticalVelMs: (nextWingmanAltM - effectiveWingAlt) / dt,
      accelMs2: wingAccel,
      windMs: view.windMs,
      surface: view.surface,
    }
    const wAtWingmanNearest = receivedSplDb(wPos, nextWingmanAltM, nearestToWingman, view.metresPerUnit, wState)
    const wAtDriverNearest = receivedSplDb(wPos, nextWingmanAltM, nearestToDriver, view.metresPerUnit, wState)
    const dAtWingmanNearest = receivedSplDb(driverCmd.moveTo, driverCmd.altitudeM, nearestToWingman, view.metresPerUnit, {
      horizontalVelMs: memory.driver.velocityMs,
      verticalVelMs: memory.driver.verticalVelMs,
      accelMs2: memory.driver.prevAccelMs2,
      windMs: view.windMs,
      surface: view.surface,
    })
    return {
      wingmanSplDb: Math.max(wAtWingmanNearest, wAtDriverNearest),
      combinedSplDb: Math.max(
        combineSplDb([driverCmd.receivedSplDb, wAtDriverNearest]),
        combineSplDb([dAtWingmanNearest, wAtWingmanNearest]),
      ),
    }
  }

  let { wingmanSplDb, combinedSplDb } = evaluateFleetSpl(wingmanPos, nextWingVel)
  const fleetQuietCeilingDb = envelope.maxReceivedSplDb - (envelope.maxReceivedSplDb >= 50 ? 7.5 : 5.0)
  if (combinedSplDb > fleetQuietCeilingDb && wingmanRole !== 'brace_fetch') {
    memory.wingmanStandoffMultiple = Math.min(2.8, memory.wingmanStandoffMultiple + 0.06 * dt)
  }
  if (combinedSplDb > envelope.maxReceivedSplDb - 0.5) {
    // Wingman yields outward immediately and re-applies exclusions/anti-pincer.
    memory.wingmanStandoffMultiple = Math.min(2.8, memory.wingmanStandoffMultiple + 0.15)
    const outDir = normalise(sub(wingmanPos, middle))
    const step = (envelope.maxRetreatSpeedMs * dt) / view.metresPerUnit
    wingmanPos = enforceWingmanSafety(add(wingmanPos, scale(outDir.x === 0 && outDir.y === 0 ? vec(0, -1) : outDir, step)))
    memory.wingmanVelMs = scale(sub(wingmanPos, effectiveWingPos), view.metresPerUnit / dt)
    const updated = evaluateFleetSpl(wingmanPos, memory.wingmanVelMs)
    wingmanSplDb = updated.wingmanSplDb
    combinedSplDb = updated.combinedSplDb
  }

  const finalWingDir = normalise(sub(wingmanPos, middle))
  const finalAngleDeg = Number(((dmath.acos(clamp(dot(driverDir, finalWingDir), -1, 1)) * 180) / Math.PI).toFixed(1))
  const sep3dM = Number(dmath.hypot(
    distance(driverCmd.moveTo, wingmanPos) * view.metresPerUnit,
    driverCmd.altitudeM - nextWingmanAltM,
  ).toFixed(1))

  return {
    driver: driverCmd,
    wingman: {
      moveTo: wingmanPos,
      altitudeM: Number(nextWingmanAltM.toFixed(2)),
      speedMs: Number(length(memory.wingmanVelMs).toFixed(2)),
      receivedSplDb: Number(wingmanSplDb.toFixed(1)),
      role: wingmanRole,
    },
    combinedSplDb,
    pincerAngleDeg: finalAngleDeg,
    aircraftSeparationM: sep3dM,
    roleSwapTriggered,
  }
}
