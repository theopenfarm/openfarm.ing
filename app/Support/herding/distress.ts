/**
 * Reading distress, startle, freeze, milling and defensive posture off
 * individual animals rather than solely off the mob average.
 *
 * Key ethological upgrades over a basic speed/turn detector:
 *  - **Dual-reference speed excess**: compares each animal against BOTH the
 *    mob median (catches one bolter in a calm mob) AND the profile's absolute
 *    walk ceiling (catches collective stampedes where >50% run together and
 *    drag the median up with them).
 *  - **Startle acceleration (`dv/dt`)**: catches sudden simultaneous jolts 2 to
 *    4 seconds before speed or smoothed turn-rate reach threshold.
 *  - **Prey freeze & immobile/downed detection**: standing rigidly still inside
 *    the flight zone while the mob walks away is fear or lameness, never a
 *    reason for the aircraft to fly closer.
 *  - **Defensive / curious approach detection**: flags animals moving directly
 *    toward the aircraft so the pilot yields immediately.
 *  - **Milling vorticity & pile-up crush density**: detects circling sheep or
 *    compressed queues at a gate before injuries occur.
 *  - **dt-independent kinematics**: all rates and EMAs scale cleanly with
 *    `tickSeconds`, so 1 Hz simulation and 10 Hz real trackers agree.
 */

import type { Vec } from './geometry'
import { clamp, cross, distance, dot, length, normalise, SpatialGrid, sub } from './geometry'
import * as dmath from './detmath'

export interface Track {
  /** Optional persistent track ID for per-animal stress memory. */
  id?: string | number
  position: Vec
  /** Normalised units per tick. */
  velocity: Vec
  /** Optional velocity from the previous tick, for startle acceleration. */
  prevVelocity?: Vec
  /**
   * Smoothed absolute heading change, in radians per second.
   * (At `tickSeconds = 1`, numerically identical to radians per tick.)
   */
  turnRate: number
  /** Optional size classification from thermal/RGB detection. */
  sizeClass?: 'adult' | 'juvenile'
}

export interface DistressContext {
  /** Profile walk speed ceiling in m/s (for collective-stampede detection). */
  maxWalkMs?: number
  /** Profile bolting speed threshold in m/s. */
  boltSpeedMs?: number
  /** Current aircraft position in normalised space (for approach/freeze checks). */
  drone?: Vec
  /** Current aircraft altitude AGL in metres. */
  altitudeM?: number
  /** Estimated flight zone radius in metres. */
  flightZoneM?: number
  /** Expected personal space in metres (for crush/pile-up detection). */
  personalSpaceM?: number
  /** Optional planned corridor unit heading (calm corridor-aligned leaders are not scattering). */
  corridorHeading?: Vec
  /** Optional gate position in normalised space (calm funnel turns around gateposts are not panic zig-zag). */
  gate?: Vec
  /** Optional known feed-patch attractors (voluntary distant curiosity toward lush grass is not fear scatter). */
  feedAttractors?: Vec[]
  /** Optional per-track persistent stress EMA map (`id -> 0..1`). */
  persistentStress?: Map<string | number, number>
}

export interface DistressReading {
  /** Per animal, 0..1. Same order as the tracks given. */
  scores: number[]
  /** The worst individual. What a stockman would actually be looking at. */
  peak: number
  /** Index of the most distressed animal, or -1 when empty. */
  worstIndex: number
  /** Share of the mob above `DISTRESS_THRESHOLD`. */
  ratio: number
  /** Animals running outright. */
  bolting: number
  /** Median animal speed in m/s. */
  medianSpeedMs: number
  /** 90th-percentile animal speed in m/s (catches fast subgroups). */
  p90SpeedMs: number
  /** Share of the mob experiencing a sudden acceleration startle spike, 0..1. */
  startleRatio: number
  /** Collective circular milling index around the mob centroid, 0..1. */
  millingIndex: number
  /** Animals packed tighter than safe personal space (pile-up risk). */
  crushCount: number
  /** Indices of animals frozen rigidly inside the flight zone while others move. */
  frozenIndices: number[]
  /** Indices of animals actively moving toward the aircraft (defensive or curious). */
  approachingDroneIndices: number[]
  /** Indices of stationary animals left far behind the mob (potential injury/birthing). */
  immobileIndices: number[]
  /** True if any juvenile is separated far from the nearest adult while moving. */
  juvenileSeparated: boolean
}

/** Above this an animal counts as distressed rather than merely brisk. */
export const DISTRESS_THRESHOLD = 0.55

/** Default speed at which an animal is running rather than walking, in m/s. */
const DEFAULT_BOLT_SPEED_MS = 2.4

/** How many times the mob's own pace counts as excessive. */
const EXCESS_MULTIPLE = 1.8

/** Turning harder than this, in radians per second, is not purposeful walking. */
const ERRATIC_TURN_RAD_S = 0.45

/** Below this an animal is standing about rather than walking. */
const IDLE_MS = 0.35

/** Acceleration magnitude (m/s^2) indicating a sudden startle jolt. */
const STARTLE_ACCEL_MS2 = 1.4

/** Default personal space in metres for pile-up crush detection. */
const DEFAULT_PERSONAL_SPACE_M = 7

/** Maximum safe distance (m) between a juvenile and its nearest adult. */
const JUVENILE_MAX_SEPARATION_M = 28

function sortedPercentile(sorted: Float64Array, p: number): number {
  if (sorted.length === 0)
    return 0
  const rank = clamp(p, 0, 1) * (sorted.length - 1)
  const low = Math.floor(rank)
  const high = Math.ceil(rank)
  if (low === high)
    return sorted[low]!
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (rank - low)
}

/**
 * Score the mob individually and collectively.
 */
export function assessDistress(
  tracks: Track[],
  metresPerUnit: number,
  tickSeconds: number,
  context: DistressContext = {},
): DistressReading {
  if (tracks.length === 0) {
    return {
      scores: [],
      peak: 0,
      worstIndex: -1,
      ratio: 0,
      bolting: 0,
      medianSpeedMs: 0,
      p90SpeedMs: 0,
      startleRatio: 0,
      millingIndex: 0,
      crushCount: 0,
      frozenIndices: [],
      approachingDroneIndices: [],
      immobileIndices: [],
      juvenileSeparated: false,
    }
  }

  const dt = Math.max(tickSeconds, 1e-3)
  const toMs = metresPerUnit / dt
  const boltSpeedMs = context.boltSpeedMs ?? DEFAULT_BOLT_SPEED_MS
  const walkLimitMs = context.maxWalkMs ?? boltSpeedMs * 0.68
  const personalSpaceM = context.personalSpaceM ?? DEFAULT_PERSONAL_SPACE_M
  // Genuine pile-up / smothering compression requires tight physical crowding
  // (< ~1.25 m) with multiple neighbours pressed in simultaneously, distinct
  // from normal 2.5 to 4 m herd bunching while walking.
  const crushThresholdM = Math.min(1.3, personalSpaceM * 0.19)

  const nTracks = tracks.length
  const speeds = new Float64Array(nTracks)
  const sortedSpeeds = new Float64Array(nTracks)
  let midX = 0
  let midY = 0
  for (let i = 0; i < nTracks; i++) {
    const t = tracks[i]!
    const spd = Math.sqrt(t.velocity.x * t.velocity.x + t.velocity.y * t.velocity.y) * toMs
    speeds[i] = spd
    sortedSpeeds[i] = spd
    midX += t.position.x
    midY += t.position.y
  }
  sortedSpeeds.sort()
  const medianSpeedMs = sortedPercentile(sortedSpeeds, 0.5)
  const p90SpeedMs = sortedPercentile(sortedSpeeds, 0.9)
  // Baseline walking reference: a calm 0.55 to 0.70 m/s walk (such as a stray
  // walking quietly back toward a grazing flock) is NOT bolting just because
  // the rest of the mob is standing still.
  const pace = Math.max(medianSpeedMs, Math.min(walkLimitMs * 0.62, 0.72), IDLE_MS)

  const middle = { x: midX / nTracks, y: midY / nTracks }

  const mobMoving = medianSpeedMs >= IDLE_MS * 1.15
  const frozenIndices: number[] = []
  const approachingDroneIndices: number[] = []
  const immobileIndices: number[] = []

  let startledCount = 0
  let angularMomentumSum = 0
  let angularDenomSum = 0
  let millingActiveCount = 0
  let crushCount = 0
  let juvenileSeparated = false

  // O(N) spatial-grid density (crush) and juvenile-to-adult proximity check.
  const positions = tracks.map(t => t.position)
  const searchCell = Math.max(JUVENILE_MAX_SEPARATION_M / Math.max(metresPerUnit, 1), crushThresholdM / Math.max(metresPerUnit, 1))
  const grid = new SpatialGrid(positions, searchCell)

  for (let i = 0; i < tracks.length; i++) {
    const a = tracks[i]!
    const ax = a.position.x
    const ay = a.position.y
    const isJuv = a.sizeClass === 'juvenile'
    let tightNeighbours = 0
    let nearestAdultM = Number.POSITIVE_INFINITY

    grid.forEachNearby(a.position, (j) => {
      if (i === j)
        return
      const b = tracks[j]!
      const dx = ax - b.position.x
      const dy = ay - b.position.y
      const gapM = Math.sqrt(dx * dx + dy * dy) * metresPerUnit
      if (gapM < crushThresholdM)
        tightNeighbours++
      if (isJuv && b.sizeClass !== 'juvenile' && gapM < nearestAdultM)
        nearestAdultM = gapM
    })

    if (tightNeighbours >= 2)
      crushCount++

    if (a.sizeClass === 'juvenile') {
      // Only fall back to full scan if no adult was found in the local grid cell.
      if (!Number.isFinite(nearestAdultM)) {
        for (let j = 0; j < tracks.length; j++) {
          if (i === j || tracks[j]!.sizeClass === 'juvenile')
            continue
          nearestAdultM = Math.min(nearestAdultM, distance(a.position, tracks[j]!.position) * metresPerUnit)
        }
      }
      if (Number.isFinite(nearestAdultM) && nearestAdultM > JUVENILE_MAX_SEPARATION_M)
        juvenileSeparated = true
    }
  }

  const scores = tracks.map((track, index) => {
    const speed = speeds[index]!

    // Track defensive or curious movement directly toward the drone.
    // Must be on the drone-facing side of the mob and within close range so
    // front animals walking inward to bunch with the herd are not misclassified.
    let approachingDrone = false
    if (context.drone && speed >= IDLE_MS * 1.2) {
      const toDrone = sub(context.drone, track.position)
      const groundM = length(toDrone) * metresPerUnit
      const altM = context.altitudeM ?? 20
      const slantM = Math.sqrt(groundM * groundM + altM * altM)
      const droneToMiddleM = distance(context.drone, middle) * metresPerUnit
      const closeWatchM = Math.min((context.flightZoneM ?? 85) * 1.05, 95)
      if (slantM < closeWatchM && groundM < droneToMiddleM && groundM > 1e-4) {
        const closingCos = dot(normalise(track.velocity), normalise(toDrone))
        if (closingCos > 0.70) {
          approachingDrone = true
          approachingDroneIndices.push(index)
        }
      }
    }

    // Track prey freeze or downed/immobile straggler while mob moves away.
    // Genuine prey-freeze only occurs well inside the active pressure zone
    // while the mob is under sustained movement (not calm grazing 115 m away).
    if (speed < IDLE_MS * 0.65) {
      const distFromMobM = distance(track.position, middle) * metresPerUnit
      if (mobMoving && distFromMobM > 55)
        immobileIndices.push(index)

      if (context.drone && mobMoving && medianSpeedMs >= 0.30) {
        const groundM = distance(track.position, context.drone) * metresPerUnit
        const altM = context.altitudeM ?? 20
        const slantM = Math.sqrt(groundM * groundM + altM * altM)
        const freezeZoneM = Math.min((context.flightZoneM ?? 85) * 0.72, 72)
        if (slantM < freezeZoneM)
          frozenIndices.push(index)
      }
    }

    // Collective milling vorticity contribution (requires meaningful motion).
    const radial = sub(track.position, middle)
    const radialLen = length(radial)
    const velLen = length(track.velocity)
    if (radialLen > 1e-5 && velLen > 1e-6 && speed >= IDLE_MS * 1.45) {
      millingActiveCount++
      angularMomentumSum += cross(radial, track.velocity)
      angularDenomSum += radialLen * velLen
    }

    // Instantaneous startle acceleration (dv/dt).
    let startle = 0
    if (track.prevVelocity) {
      const dvMs = distance(track.velocity, track.prevVelocity) * toMs
      const accelMs2 = dvMs / dt
      if (accelMs2 >= STARTLE_ACCEL_MS2)
        startledCount++
      startle = clamp((accelMs2 - STARTLE_ACCEL_MS2 * 0.65) / (STARTLE_ACCEL_MS2 * 1.4), 0, 1)
    }

    // Standing still with no startle impulse is not kinetic distress.
    if (speed < IDLE_MS && startle < 0.25)
      return 0

    // Dual-reference speed excess: catches BOTH a lone bolter against a calm
    // median AND a collective stampede where the whole mob runs together.
    const relativeExcess = clamp((speed / pace - 1) / (EXCESS_MULTIPLE - 1), 0, 1)
    const absoluteExcess = speed > walkLimitMs
      ? clamp((speed - walkLimitMs) / Math.max(boltSpeedMs - walkLimitMs, 0.35), 0, 1)
      : 0
    const excess = Math.max(relativeExcess, absoluteExcess)

    // Calm lead animals stepping purposefully forward along the planned
    // corridor heading within the legal walk ceiling are leading the herd
    // through the gate, not scattering outward in panic; likewise, smooth
    // cornering right inside a gate throat (< 22 m from gate) is normal
    // gate-funnel geometry rather than erratic zig-zagging.
    const leadingCorridor = context.corridorHeading != null
      && speed <= walkLimitMs
      && velLen > 1e-6
      && dot(normalise(track.velocity), context.corridorHeading) > 0.60
    // Calm animals walking inward to rejoin the center of the herd at normal
    // walking speed are bunching back into company, not bolting or panicking.
    const rejoiningCompany = radialLen > 1e-6
      && speed <= walkLimitMs
      && velLen > 1e-6
      && dot(normalise(track.velocity), normalise(radial)) < -0.75
    // Calm animals walking along the dividing fence directly into the gate
    // throat (< 42 m from gate) are funneling through the opening rather than
    // scattering outward or zig-zagging in panic.
    const gateDistM = context.gate != null ? distance(track.position, context.gate) * metresPerUnit : Number.POSITIVE_INFINITY
    const toGateDot = (context.gate != null && gateDistM > 1 && velLen > 1e-6)
      ? dot(normalise(track.velocity), normalise(sub(context.gate, track.position)))
      : -1
    const funnelingToGate = context.gate != null
      && (
        (gateDistM < 34 && speed <= walkLimitMs * 1.06 && track.turnRate < 0.35 && toGateDot > 0.52)
        || (gateDistM < 44 && speed < boltSpeedMs * 0.85 && track.turnRate < 0.20 && toGateDot > 0.42)
      )
    const inGateFunnel = context.gate != null
      && gateDistM < 22
      && speed <= walkLimitMs
    const erratic = clamp(track.turnRate / ERRATIC_TURN_RAD_S, 0, 1) * (inGateFunnel ? 0.45 : rejoiningCompany ? 0.60 : 1)

    // Animals clear of the close panic zone (> 40 m slant) walking straight
    // (low turn rate, below bolting speed) directly toward a known lush feed
    // patch are displaying voluntary foraging pull rather than fear scatter;
    // breakaway interception still heads them back via `head_breakaway`, while
    // close-range pressure or erratic bolting retains full scatter weight.
    let luredToFeed = false
    if (
      context.feedAttractors
      && context.feedAttractors.length > 0
      && context.drone
      && velLen > 1e-6
      && speed < boltSpeedMs
      && track.turnRate < 0.18
    ) {
      const gM = distance(track.position, context.drone) * metresPerUnit
      const altM = context.altitudeM ?? 20
      const slantM = Math.sqrt(gM * gM + altM * altM)
      if (slantM > 40) {
        const velDir = normalise(track.velocity)
        for (const feed of context.feedAttractors) {
          const toFeed = sub(feed, track.position)
          if (length(toFeed) * metresPerUnit > 6 && dot(velDir, normalise(toFeed)) > 0.85) {
            luredToFeed = true
            break
          }
        }
      }
    }

    const outward = radialLen < 1e-6 || approachingDrone || leadingCorridor || funnelingToGate || inGateFunnel || luredToFeed
      ? 0
      : clamp(dot(track.velocity, normalise(radial)) / Math.max(velLen, 1e-9), 0, 1)

    const motion = clamp(speed / boltSpeedMs, 0, 1)

    const rawScore = clamp(
      excess * 0.50
      + motion * erratic * 0.30
      + motion * outward * 0.35
      + startle * 0.25,
      0,
      1,
    )
    // A curious/defensive animal walking slowly toward the drone is handled
    // via `approachingDroneIndices` rather than masquerading as a bolter.
    const score = approachingDrone && speed < walkLimitMs ? Math.min(rawScore, 0.45) : rawScore

    if (context.persistentStress && track.id != null) {
      const prev = context.persistentStress.get(track.id) ?? 0
      const alpha = 1 - dmath.exp(-dt / 12)
      context.persistentStress.set(track.id, prev * (1 - alpha) + score * alpha)
    }

    return score
  })

  let peak = 0
  let worstIndex = -1
  let distressed = 0
  for (let i = 0; i < scores.length; i++) {
    const s = scores[i]!
    if (s > peak) {
      peak = s
      worstIndex = i
    }
    if (s >= DISTRESS_THRESHOLD)
      distressed++
  }

  // Milling index is only meaningful for a real panic vortex:
  //  1. A substantial share of the mob (>= 30%) is actively moving,
  //  2. The mob is moving briskly or showing real agitation (not a calm 0.3 m/s
  //     fence-line ribbon walking around a bend), AND
  //  3. Moving animals span opposite sides of the centroid (opposite-hemisphere
  //     angular circulation rather than a one-sided line turning together).
  const activeVortexKinematics = medianSpeedMs >= 0.45 || p90SpeedMs >= 0.78 || peak >= 0.42
  let opposingHemisphereFlux = false
  if (millingActiveCount >= 4 && activeVortexKinematics) {
    let minX = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (let i = 0; i < tracks.length; i++) {
      if (speeds[i]! < IDLE_MS * 1.45)
        continue
      const dx = tracks[i]!.position.x - middle.x
      const dy = tracks[i]!.position.y - middle.y
      if (dx < minX) minX = dx
      if (dx > maxX) maxX = dx
      if (dy < minY) minY = dy
      if (dy > maxY) maxY = dy
    }
    // Compact circular vortex has moving animals on both sides of the centroid
    // along both axes, rather than an elongated one-sided ribbon.
    const spanX = Math.max(maxX - minX, 1e-6)
    const spanY = Math.max(maxY - minY, 1e-6)
    const aspect = Math.max(spanX, spanY) / Math.min(spanX, spanY)
    opposingHemisphereFlux = minX < 0 && maxX > 0 && minY < 0 && maxY > 0 && aspect < 2.6
  }
  const millingIndex = angularDenomSum > 1e-9
    && millingActiveCount >= Math.max(3, Math.ceil(tracks.length * 0.30))
    && activeVortexKinematics
    && opposingHemisphereFlux
    ? clamp(Math.abs(angularMomentumSum) / angularDenomSum, 0, 1)
    : 0

  return {
    scores,
    peak,
    worstIndex,
    ratio: distressed / tracks.length,
    bolting: speeds.filter(speed => speed >= boltSpeedMs).length,
    medianSpeedMs,
    p90SpeedMs,
    startleRatio: startledCount / tracks.length,
    millingIndex,
    crushCount,
    frozenIndices,
    approachingDroneIndices,
    immobileIndices,
    juvenileSeparated,
  }
}

/**
 * Smooth a heading change into a turn rate (radians per second).
 *
 * Uses a time-constant EMA when `tickSeconds` differs from 1 so a 10 Hz
 * detector and a 1 Hz simulator produce the same turn-rate signal.
 */
export function smoothTurn(
  previous: number,
  from: Vec,
  to: Vec,
  alpha = 0.25,
  tickSeconds = 1,
): number {
  const dt = Math.max(tickSeconds, 1e-3)
  // Equivalent continuous-time decay when dt != 1.
  const effectiveAlpha = Math.abs(dt - 1) < 1e-6
    ? alpha
    : 1 - dmath.pow(1 - clamp(alpha, 0.01, 0.99), dt)

  if (length(from) < 1e-9 || length(to) < 1e-9)
    return previous * (1 - effectiveAlpha)

  const a = normalise(from)
  const b = normalise(to)
  const cos = clamp(dot(a, b), -1, 1)
  const rateRadPerSec = dmath.acos(cos) / dt

  return previous * (1 - effectiveAlpha) + rateRadPerSec * effectiveAlpha
}

/**
 * Spatial packing density (head per square metre) around the gate opening.
 *
 * Counts animals inside a disc of radius `radiusM` centred on `gate` divided by
 * the disc area (`pi * r^2`). Values above ~0.45 head/m2 flag gate-post crush risk.
 */
export function gateCrowdDensityPerM2(
  animals: readonly Vec[],
  gate: Vec,
  metresPerUnit: number,
  radiusM = 15,
): number {
  if (animals.length === 0 || metresPerUnit <= 0 || radiusM <= 0)
    return 0
  const rUnitsSq = dmath.pow(radiusM / metresPerUnit, 2)
  let inside = 0
  for (let i = 0; i < animals.length; i++) {
    const a = animals[i]!
    const dx = a.x - gate.x
    const dy = a.y - gate.y
    if (dx * dx + dy * dy <= rUnitsSq)
      inside++
  }
  const areaM2 = Math.PI * radiusM * radiusM
  return Number((inside / areaM2).toFixed(3))
}
