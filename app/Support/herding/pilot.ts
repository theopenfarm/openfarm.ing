/**
 * The controller. Given where the mob is, how individuals are behaving, and
 * what the terrain, weather, and obstacles are doing, decide where the
 * aircraft should move, how slowly and quietly it must fly, and when to
 * freeze, back off, yield, gather, or stop.
 *
 * Built around real low-stress stockmanship (Grandin / Bud Williams),
 * multirotor aeroacoustics, and formal standoff barriers:
 *
 *  1. **Staged first contact (`acclimate` -> `probe` -> `drive`)**: arrive
 *     outside the flight zone at height, hold still to gauge baseline reaction,
 *     and discover the mob's actual flight zone gently before driving.
 *  2. **Quiet slow kinematics & visual stealth**: velocity, airspeed,
 *     acceleration, noise-bounded climb/descent caps, and downward-LED/strobe
 *     suppression live inside the controller itself.
 *  3. **Zero-lag startle backoff & calm hysteresis (`freeze_yield` ->
 *     `soft_backoff` -> `hold_settle`)**: freeze pursuit on agitation, back
 *     away immediately on collective startles, ratchet working floors upward
 *     with each ease-off, and hold for the full `settleSeconds` window.
 *  4. **Expert stockmanship maneuvers**:
 *     - Accordion compression guard (eases when rear catches a stalled front)
 *     - Bud Williams pulse-and-release micro-reward during calm walking
 *     - Lead-shoulder flank bending when leaders drift off-corridor
 *     - Gate-balking recovery sweep & leader-follow release pause
 *     - Wide-outrun `road_guard` intercept when stock trend toward a road
 *     - Coherent `gather_subgroup` triage (never harassing immobile/lame stock)
 *     - Quiet pass-by speed & altitude guard around stationary lame animals
 *  5. **Terrain, attractors & obstacle deconfliction**: slope-aware downhill
 *     caution, water-trough drinking grace, anti-solar shadow bias, and
 *     immediate `human_yield` whenever a person, dog, or vehicle enters.
 *  6. **Per-animal Control Barrier Function (CBF) & perimeter orbit**:
 *     inflated by tracker uncertainty sigma, with wider bubbles around
 *     frightened or approaching animals, and no-overflight perimeter arcing.
 */

import type { AcousticState, GroundSurface } from './acoustics'
import type { DistressReading, Track } from './distress'
import type { Breach, BreachMemory, Envelope, LivestockSpecies } from './envelope'
import type { HerdPriorKnowledge, PerceptionWeather, TerrainFeature } from './environment'
import type { Ring, Vec } from './geometry'
import type { Corridor } from './planner'
import {
  distanceCompensatedSpeakerSplDb,
  isQuietHours,
  livestockPerceivedSplDb,
  maxQuietClimbRateMs,
  maxShearSafeAltitudeM,
  minDownwashSafeAltitudeM,
  receivedSplDb,
  thermalContrastSigmaM,
  windAcousticStandoffBonusM,
  windAtAltitudeMs,
} from './acoustics'
import { assessDistress, gateCrowdDensityPerM2 } from './distress'
import { assess } from './envelope'
import { elevationAtM, perceptionDegradationFromWeather } from './environment'
import {
  add,
  centroid,
  clamp,
  clampToField,
  closestFencePoint,
  closestPointOnSegment,
  cross,
  distance,
  distanceToNearestRing,
  distanceToSegment,
  dot,
  groundShadowPosition,
  groups,
  length,
  normalise,
  outwardNormalFromRing,
  pointInRing,
  ringCentroid,
  rotate,
  scale,
  sub,
  vec,
} from './geometry'
import * as dmath from './detmath'

export type PilotPhase
  = | 'acclimate'
    | 'probe'
    | 'drive'
    | 'gate_pace'
    | 'gate_balk_sweep'
    | 'gather_subgroup'
    | 'head_breakaway'
    | 'road_guard'
    | 'freeze_yield'
    | 'soft_backoff'
    | 'hold_settle'
    | 'human_yield'
    | 'perception_hold'
    | 'arrived'
    | 'abort'

/** Recognizable sheepdog stockmanship maneuver for telemetry, timelines, and UI. */
export type DogManeuver
  = | 'acclimate_hold'
    | 'outrun_cast'
    | 'lift_pause'
    | 'fetch_strays'
    | 'peel_corner'
    | 'head_breakaway'
    | 'flank_wear'
    | 'balance_drive'
    | 'gate_post_guard'
    | 'gate_funnel'
    | 'balk_sweep'
    | 'lie_down_reward'
    | 'maternal_pace'
    | 'road_intercept'
    | 'yield_climb'
    | 'settle_hold'
    | 'human_yield'
    | 'perception_hold'
    | 'brace_hold'
    | 'arrived'
    | 'abort'

export type DogStyleKind = 'strong_eye' | 'loose_eye'

export interface DogStyleProfile {
  kind: DogStyleKind
  weaveRateScale: number
  lieDownSec: number
  liftPauseSec: number
  outrunMarginBonusM: number
}

/**
 * Resolve species-adaptive working dog style:
 *  - `strong_eye` (Border Collie style) for sheep, horses, and shy mobs
 *  - `loose_eye` (Kelpie style) for calm/standard cattle and goats
 */
export function dogStyleFor(species: LivestockSpecies | undefined, envelope: Envelope): DogStyleProfile {
  const strongEye = species === 'sheep' || species === 'horses' || envelope.minStandoffM >= 35
  if (strongEye) {
    return {
      kind: 'strong_eye',
      weaveRateScale: 0.82,
      lieDownSec: 3.0,
      liftPauseSec: 3.5,
      outrunMarginBonusM: 8,
    }
  }
  return {
    kind: 'loose_eye',
    weaveRateScale: 1.12,
    lieDownSec: 2.0,
    liftPauseSec: 2.5,
    outrunMarginBonusM: 0,
  }
}

export interface SpeakerCommand {
  active: boolean
  /** Distance-compensated output SPL at 1 m in dB(A) when active (0 when muted). */
  spl1mDb: number
  cue: 'none' | 'soft_call' | 'whistle'
}

export interface VisualStealthCommand {
  /** Turn off downward-facing LEDs near livestock to prevent ground flash startle. */
  downwardLedsOff: boolean
  /** Switch bright flashing strobes to steady low-intensity navigation lights. */
  strobeSuppressed: boolean
}

export interface ObstacleTrack {
  kind: 'human' | 'dog' | 'vehicle' | 'wildlife' | 'fawn'
  position: Vec
  velocity?: Vec
}

export interface PastureAttractor {
  kind: 'water' | 'shade' | 'feed'
  position: Vec
}

export interface AirspaceObstacle {
  kind: 'tree' | 'powerline' | 'building' | 'no_fly'
  ring: Ring
  /** Height of the obstacle top in metres AGL. */
  maxHeightM: number
  /** Horizontal lateral buffer in metres when flying below `maxHeightM + 10`. */
  clearanceM?: number
}

export type GateStatus = 'verified_open' | 'unverified' | 'closed'

export interface PilotView {
  /** Per-animal tracks. The same shape a real detector produces. */
  tracks: Track[]
  drone: Vec
  /** Height above ground level (AGL), in metres. */
  altitudeM: number
  corridor: Corridor
  /** The block the mob is leaving (for fence-pinning avoidance and tail checks). */
  origin?: Ring
  /** The block the mob is being moved onto. */
  destination?: Ring
  /** The gate opening between origin and destination, if known. */
  gate?: Vec
  /** Gate opening width in metres, if surveyed. */
  gateWidthM?: number
  /** Physical gate latch status (abort immediately if `closed`). */
  gateStatus?: GateStatus
  exclusions: Ring[]
  /** 3D vertical airspace obstacles (power lines, tall trees, barns, turbines). */
  airspaceObstacles?: AirspaceObstacle[]
  metresPerUnit: number
  tickSeconds: number
  /** Mob speed this tick, averaged across the animals. */
  mobSpeedMs: number
  /** How long the mob has been under pressure, in minutes. */
  driveMinutes: number
  /** Expected head count for perception-dropout failsafe. */
  expectedHead?: number
  /** Species for audiometric awareness. */
  species?: LivestockSpecies
  /** Ambient 10 m wind velocity in m/s (direction wind blows toward). */
  windMs?: Vec
  /** Ambient air temperature in Celsius (for midday thermal-crossover uncertainty). */
  ambientTempC?: number
  /** True when pasture soil is dry/dusty (enforces rotor downwash altitude floor). */
  dryDustyGround?: boolean
  /** Optional camera horizontal FOV in degrees to keep 100% of herd inside frustum. */
  cameraFovDeg?: number
  /** Sun azimuth in radians (0 = North/-y, PI/2 = East/+x) for shadow avoidance. */
  sunAzimuthRad?: number
  /** Sun elevation above horizon in radians. */
  sunElevationRad?: number
  /** Local clock hour 0..23 for statutory quiet hours (`Nachtruhe`). */
  localHour?: number
  /** Terrain slope along the corridor in degrees (+uphill, -downhill). */
  terrainSlopeDeg?: number
  /** Ground elevation under the mob in metres MSL (for AGL awareness). */
  groundElevationM?: number
  /** Ground surface type for acoustic reflection modelling. */
  surface?: GroundSurface
  /** Optional non-livestock obstacles (humans, dogs, vehicles, bedded fawns). */
  obstacles?: ObstacleTrack[]
  /** Optional pasture attractors (water troughs, shade trees, feeders). */
  attractors?: PastureAttractor[]
  /** Optional tracking uncertainty sigma (m) from `TrackFilter` to inflate CBF. */
  uncertaintySigmaM?: number
  /** True when cooperative Brace mode asks Driver to hold main flock while Wingman fetches a stray. */
  braceHold?: boolean
  /** Optional indices/positions already delegated to the cooperative Wingman to fetch. */
  delegatedStrayCenter?: Vec
  /** Optional aircraft battery remaining (0..100) for reserve-aware RTH safety. */
  batteryPct?: number
  /** Optional wind-adjusted RTH reserve floor (0..100) below which the aircraft withdraws safely. */
  rthReservePct?: number
  /** Optional weather factors degrading optical/thermal tracking confidence. */
  perceptionWeather?: PerceptionWeather
  /** Optional 2D terrain heightfield features (hills, ridges, gullies) for true AGL clearance. */
  terrainFeatures?: TerrainFeature[]
}

export interface PilotMemory {
  breaches: BreachMemory
  /** Current behavioral state in the de-escalation state machine. */
  phase: PilotPhase
  /** Current back-off, as a multiple of the session's working minimum standoff. */
  standoffMultiple: number
  /** Current target height AGL, in metres. Ramped smoothly within quiet climb caps. */
  altitudeM: number
  /** Current commanded horizontal velocity in m/s (for accel/jerk smoothing). */
  velocityMs: Vec
  /** Current commanded vertical velocity in m/s (+up, -down). */
  verticalVelMs: number
  /** Previous acceleration magnitude (m/s^2) for jerk/tonal-whine monitoring. */
  prevAccelMs2: number
  /** Which corridor waypoint the mob is being walked toward. */
  legIndex: number
  /** Consecutive seconds the mob has been agitated, for the response ladder. */
  agitatedTicks: number
  /** Consecutive seconds of genuine calm since the last agitation event. */
  calmStreakSeconds: number
  /** Total elapsed seconds in the current move. */
  elapsedSeconds: number
  /** Total cumulative seconds spent in an agitated / yield / backoff state. */
  totalAgitatedSeconds: number
  /** Seconds spent in the initial high-altitude acclimation hold. */
  acclimateElapsedSeconds: number
  /** How many separate times this move has had to ease off. Kept for the move record. */
  easeOffs: number
  /** True while currently inside a counted ease-off episode (debounces flicker). */
  inEaseEpisode: boolean
  /** Ratcheted working standoff floor for this move (rises with each ease-off). */
  sessionMinStandoffM: number
  /** Ratcheted working altitude floor for this move (rises with each ease-off). */
  sessionMinAltitudeM: number
  /** Empirically observed flight-zone radius once the mob begins moving calmly. */
  observedFlightZoneM: number
  /** Seconds since the last directional speaker cue ended. */
  speakerCooldownSeconds: number
  /** Remaining duration of the currently active speaker cue. */
  speakerActiveSeconds: number
  /** Total discrete speaker cues emitted during this move. */
  speakerCueCount: number
  /** Consecutive speaker cues that produced no forward movement (fatigue cutoff). */
  unansweredSpeakerCues: number
  /** True once speaker is muted for the remainder of the move due to cue fatigue. */
  speakerFatigued: boolean
  /** Slow pendulum phase (radians) for subtle rear-quarter working arc. */
  pendulumPhase: number
  /** Seconds spent walking steadily in the ideal pace band (Bud Williams reward). */
  idealWalkSeconds: number
  /** Seconds spent calmly stalled right in front of a gate (balk detection). */
  gateBalkSeconds: number
  /** Seconds front animals pressed against an unverified gate with zero crossings. */
  suspectedClosedGateSeconds: number
  /** Remaining seconds of leader-follow pause right after first animals cross gate. */
  leaderFollowPauseSeconds: number
  /** True once leader-follow pause has already been granted for this gate. */
  leaderFollowTriggered: boolean
  /** Seconds spent pausing calmly while stock drink at a water trough. */
  waterPauseSeconds: number
  /** Seconds spent waiting for final tail animals after 80% crossed. */
  tailFinishSeconds: number
  /** Seconds spent calm and stalled (allows safe altitude floor relaxation). */
  stalledCalmSeconds: number
  /** Previous mob centroid for computing corridor progress velocity. */
  prevCentroid: Vec | null
  /** Previous mob speed in m/s for predictive lead-eye pace derivative control. */
  prevMobSpeedMs?: number
  /** Committed stray-pocket centroid during active Border Collie gather. */
  gatherTargetCenter: Vec | null
  /** Committed main-body merge anchor during initial paddock gather (prevents ping-pong). */
  gatherAnchorCenter?: Vec | null
  /** True when the drone was aligned behind the stray pocket on the prior tick. */
  gatherWasAligned: boolean
  /** Remaining seconds of ISDS top-of-outrun lift pause before walking up. */
  liftPauseSeconds: number
  /** Remaining seconds of Bud Williams "lie down / stand there" compliance pause. */
  lieDownPauseSeconds: number
  /** Cooldown between lie-down compliance pauses so forward progress stays brisk. */
  lieDownCooldownSeconds: number
  /** Remaining seconds of proactive maternal pair wait-and-call pacing pause. */
  maternalPauseSeconds: number
  /** Cooldown between maternal wait-and-call pauses. */
  maternalCooldownSeconds: number
  /** Active stockdog maneuver label from the last tick. */
  maneuver: DogManeuver
  /**
   * Whether the mob has been gathered into one coherent body (`>= 75%` in the
   * main group). Starts `true` when the mob begins gathered; when a mob starts
   * naturally scattered across a paddock, stays `false` until the initial
   * paddock gather merges it, then latches `true` so subsequent splits abort.
   */
  initialGatherComplete?: boolean
  /** Initial maximum pasture spread (m) recorded at takeoff so wide-paddock gathers keep high outruns and calm working height until merged. */
  initialSpreadM?: number
  /** Elapsed seconds when initial paddock gather completed (gives strays a brief calm rejoin window). */
  gatherCompletedAtSec?: number
  /** True once a large mob revealed flighty individuals requiring an elevated working floor. */
  flightyMobDetected?: boolean
  /** True once a protective/defensive individual challenged the aircraft (learn its boundary). */
  defensiveMobDetected?: boolean
  /** Committed orbit side (`-1` left / `1` right) during an `outrun_cast` to prevent symmetry oscillation. */
  outrunSide?: -1 | 1
  /** Per-track persistent stress memory (`track.id -> 0..1`). */
  persistentStress: Map<string | number, number>
  /** Seconds of calm proximity where a stationary animal refused to move. */
  immobileAttemptSeconds: Map<string | number, number>
  /** Track IDs confirmed immobile/downed (never harassed, excluded from gather). */
  confirmedImmobileIds: Set<string | number>
}

export interface PilotCommand {
  /** Where the aircraft should be next tick, in normalised field space. */
  moveTo: Vec
  /** The height AGL it should hold next tick, in metres. */
  altitudeM: number
  /** Actual horizontal speed commanded this tick, in m/s. */
  speedMs: number
  /** Actual vertical rate commanded this tick, in m/s (+up, -down). */
  verticalRateMs: number
  /** The slant standoff it is holding, in metres. Reported, not just used. */
  standoffM: number
  /** Estimated A-weighted sound level received at the nearest animal, dB(A). */
  receivedSplDb: number
  /** Active behavioral phase of the de-escalation state machine. */
  phase: PilotPhase
  /** Specific recognizable stockdog maneuver executed this tick. */
  maneuver: DogManeuver
  /** Directional speaker command (silent by default). */
  speaker: SpeakerCommand
  /** Visual lighting stealth state near livestock. */
  visualStealth: VisualStealthCommand
  /** What the mob is telling us, per animal. */
  distress: DistressReading
  /** Set when the move must stop. */
  abort: Breach | null
  /** True once the mob is on the destination block. */
  arrived: boolean
}

export function extractPriorKnowledge(
  memory: PilotMemory,
  calmMovesCompleted = 0,
): HerdPriorKnowledge {
  return {
    observedFlightZoneM: memory.observedFlightZoneM > 0 ? Number(memory.observedFlightZoneM.toFixed(1)) : 0,
    preferredMinAltitudeM: Number(memory.sessionMinAltitudeM.toFixed(1)),
    preferredMinStandoffM: Number(memory.sessionMinStandoffM.toFixed(1)),
    flightyMobDetected: Boolean(memory.flightyMobDetected),
    defensiveMobDetected: Boolean(memory.defensiveMobDetected),
    calmMovesCompleted,
  }
}

export function freshMemory(envelope?: Envelope, prior?: HerdPriorKnowledge): PilotMemory {
  const minAlt = envelope?.minAltitudeM ?? 20
  const maxAlt = envelope?.maxAltitudeM ?? 110
  // Tight acoustic envelopes with low floors (e.g. sheep with lambs at 35 m)
  // start at outrun height (53 m) so initial casts stay >= 8 dB below ceiling;
  // shy mobs (40 m floor) start at their quiet steady-cruise floor (+5 m) so
  // they never need mid-gate climbs (+1.4 dB thrust spikes).
  const baseStartAlt = (envelope && envelope.maxReceivedSplDb <= 46 && minAlt < 38)
    ? Math.min(maxAlt, minAlt + 18)
    : Math.min(maxAlt, minAlt + 6)
  const learnedAltFloor = prior?.preferredMinAltitudeM
    ? clamp(prior.preferredMinAltitudeM, minAlt, Math.min(maxAlt * 0.75, minAlt + (prior.defensiveMobDetected ? 8 : 22)))
    : minAlt
  const startAlt = Math.min(maxAlt, Math.max(baseStartAlt, learnedAltFloor))
  const baseStandoff = envelope?.minStandoffM ?? 25
  const learnedStandoffFloor = prior?.preferredMinStandoffM
    ? clamp(prior.preferredMinStandoffM, baseStandoff, baseStandoff * (prior.defensiveMobDetected ? 1.12 : 1.32))
    : baseStandoff
  // When warm-starting from prior herd memory, we already hold the mob's
  // learned calm standoff floor, so start directly at 1.0x instead of stacking 1.35x.
  const initialStandoffMult = (learnedStandoffFloor > baseStandoff + 1 || learnedAltFloor > minAlt + 4) ? 1.0 : 1.35
  return {
    breaches: {},
    phase: 'acclimate',
    standoffMultiple: initialStandoffMult,
    altitudeM: startAlt,
    velocityMs: vec(0, 0),
    verticalVelMs: 0,
    prevAccelMs2: 0,
    legIndex: 1,
    agitatedTicks: 0,
    calmStreakSeconds: 0,
    elapsedSeconds: 0,
    totalAgitatedSeconds: 0,
    acclimateElapsedSeconds: 0,
    easeOffs: 0,
    inEaseEpisode: false,
    sessionMinStandoffM: learnedStandoffFloor,
    sessionMinAltitudeM: learnedAltFloor,
    observedFlightZoneM: prior?.observedFlightZoneM ?? 0,
    flightyMobDetected: prior?.flightyMobDetected ? true : undefined,
    defensiveMobDetected: prior?.defensiveMobDetected ? true : undefined,
    speakerCooldownSeconds: 10,
    speakerActiveSeconds: 0,
    speakerCueCount: 0,
    unansweredSpeakerCues: 0,
    speakerFatigued: false,
    pendulumPhase: 0,
    idealWalkSeconds: 0,
    gateBalkSeconds: 0,
    suspectedClosedGateSeconds: 0,
    leaderFollowPauseSeconds: 0,
    leaderFollowTriggered: false,
    waterPauseSeconds: 0,
    tailFinishSeconds: 0,
    stalledCalmSeconds: 0,
    prevCentroid: null,
    prevMobSpeedMs: 0,
    gatherTargetCenter: null,
    gatherAnchorCenter: null,
    gatherWasAligned: false,
    liftPauseSeconds: 0,
    lieDownPauseSeconds: 0,
    lieDownCooldownSeconds: 0,
    maternalPauseSeconds: 0,
    maternalCooldownSeconds: 0,
    maneuver: 'acclimate_hold',
    persistentStress: new Map(),
    immobileAttemptSeconds: new Map(),
    confirmedImmobileIds: new Set(),
  }
}

const ARRIVE_RADIUS_M = 34
const ARRIVED_MIN_SHARE = 0.85
const ARRIVED_FULL_SHARE = 0.995
const MAX_TAIL_FINISH_SECONDS = 105
const MAX_STANDOFF_MULTIPLE = 2.8
const BACK_OFF_PER_SEC = 0.08
const CLOSE_IN_PER_SEC = 0.025
const TOO_FAST = 0.66
const STALLED = 0.38
const REAR_WEIGHT = 0.48
const MAX_ANCHOR_LAG = 2.2
const MIN_GROUND_FRACTION = 0.72
const STEER_LOOKAHEAD_M = 72
const MAX_STEER = 0.95
const EASE_AT = 0.40
const GIVE_GROUND_AT = 1.45
const REAR_QUARTER_ANGLE_RAD = 0.24
const GATE_BALK_SWEEP_RAD = 0.45 // ~26 deg wide eye-catching sweep
const PENDULUM_RAD_PER_SEC = 0.055
const STANDOFF_CUSHION_M = 3.2
const MAX_ELEVATION_RAD = 1.01

/**
 * The animal furthest back along the direction of travel, excluding stationary
 * immobile stragglers far behind the mob.
 */
function rearmostActive(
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
function tailPercentilePoint(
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
function herdFrontRearKinematics(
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
function hazardInterceptCheck(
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

interface GatherPlan {
  strayCenter: Vec
  strayPoints: Vec[]
  mainBody: Vec[]
  mainCenter: Vec
  rejoinTarget: Vec
  /** True when the stray pocket is tucked into a fence corner and needs peel-and-draw. */
  inCorner: boolean
  /** True when chaining a distant pocket through an intermediate pocket in one sweep. */
  lookBackChained: boolean
}

interface BreakawayPlan {
  /** Predicted position of the breaking animal(s) 3.5 s ahead. */
  predictedPos: Vec
  /** Current position of the lead breakaway animal. */
  animalPos: Vec
  /** Direction the breakaway is escaping along. */
  escapeDir: Vec
  /** Direction back into the main flock. */
  returnDir: Vec
}

/**
 * Detect an early flank breakaway BEFORE it separates 34 m from the flock.
 *
 * Just like a trial Border Collie reading an outer ewe's shoulder, if 1 to 5
 * outer-wing animals accelerate radially outward away from the main body (and
 * NOT toward the destination gate), return a predictive shoulder-intercept plan.
 */
function findBreakaway(
  tracks: Track[],
  activeMiddle: Vec,
  heading: Vec,
  confirmedImmobileSet: Set<number>,
  destination: Ring | undefined,
  exclusions: Ring[],
  metresPerUnit: number,
  dt: number,
): BreakawayPlan | null {
  if (tracks.length < 8)
    return null

  const toMs = metresPerUnit / dt
  let bestScore = 0
  let best: BreakawayPlan | null = null

  for (let i = 0; i < tracks.length; i++) {
    if (confirmedImmobileSet.has(i))
      continue
    const t = tracks[i]!
    if (destination && pointInRing(t.position, destination))
      continue
    if (exclusions.some(r => pointInRing(t.position, r)))
      continue

    const spdMs = length(t.velocity) * toMs
    if (spdMs < 0.92)
      continue

    const fromCenter = sub(t.position, activeMiddle)
    const distM = length(fromCenter) * metresPerUnit
    if (distM < 18)
      continue

    const radialDir = normalise(fromCenter)
    const velDir = normalise(t.velocity)
    const radialOutMs = dot(velDir, radialDir) * spdMs
    const alongCorridorCos = dot(velDir, heading)

    // Must be peeling laterally or backward OUT of the flock, not striding ahead
    // along the corridor toward the gate.
    if (radialOutMs < 0.68 || alongCorridorCos > 0.55)
      continue

    const score = radialOutMs * 1.4 + Math.min(distM, 60) * 0.04
    if (score > bestScore) {
      bestScore = score
      const lookaheadTicks = clamp(3.5 / dt, 1, 6)
      const predictedPos = clampToField(add(t.position, scale(t.velocity, lookaheadTicks)))
      best = {
        predictedPos,
        animalPos: t.position,
        escapeDir: velDir,
        returnDir: scale(radialDir, -1),
      }
    }
  }

  return best
}

/**
 * Border Collie stray & pocket detector with:
 *  - Single-stray sensitivity (>= 1 healthy detached animal)
 *  - Multi-pocket look-back chaining (scoops two pockets on one flank in a single sweep)
 *  - Fence-corner detection (`inCorner`) for wire-safe peel-and-draw extraction
 *  - Optional cooperative Brace exclusion (`delegatedStrayCenter`)
 */
function findGatherPlan(
  animals: Vec[],
  confirmedImmobileSet: Set<number>,
  drone: Vec,
  heading: Vec,
  reachUnits: number,
  metresPerUnit: number,
  origin: Ring | undefined,
  destination: Ring | undefined,
  gate: Vec | undefined,
  exclusions: Ring[],
  prevTarget: Vec | null,
  delegatedStrayCenter?: Vec,
  initialGathering = false,
  prevAnchor: Vec | null = null,
): GatherPlan | null {
  const active: Vec[] = []
  for (let i = 0; i < animals.length; i++) {
    if (!confirmedImmobileSet.has(i))
      active.push(animals[i]!)
  }
  if (active.length < 4)
    return null

  const bunches = groups(active, reachUnits)
  if (bunches.length < 2)
    return null

  if (initialGathering && gate) {
    // True Border Collie paddock gather: anchor the merge on the substantial
    // pocket closest to the gate, and keep strong hysteresis on `prevAnchor`
    // so pushing one pocket forward never flips `mainBody` and causes the
    // aircraft to ping-pong back and forth across the paddock.
    const maxLen = bunches.reduce((m, b) => Math.max(m, b.length), 1)
    bunches.sort((a, b) => {
      const aCenter = centroid(a)
      const bCenter = centroid(b)
      const aSticky = prevAnchor && distance(aCenter, prevAnchor) * metresPerUnit < 85 && a.length >= 4 ? 1 : 0
      const bSticky = prevAnchor && distance(bCenter, prevAnchor) * metresPerUnit < 85 && b.length >= 4 ? 1 : 0
      if (aSticky !== bSticky)
        return bSticky - aSticky
      const aSubstantial = a.length >= Math.max(4, maxLen * 0.22) ? 1 : 0
      const bSubstantial = b.length >= Math.max(4, maxLen * 0.22) ? 1 : 0
      if (aSubstantial !== bSubstantial)
        return bSubstantial - aSubstantial
      const distA = distance(aCenter, gate) * metresPerUnit
      const distB = distance(bCenter, gate) * metresPerUnit
      return (distA - a.length * 1.5) - (distB - b.length * 1.5)
    })
  }
  else {
    bunches.sort((a, b) => b.length - a.length)
  }
  const mainBody = bunches[0]!
  const mainCenter = centroid(mainBody)
  const mainOnDestShare = destination
    ? mainBody.filter(p => pointInRing(p, destination)).length / mainBody.length
    : 0

  interface Candidate {
    points: Vec[]
    center: Vec
    edgeGapM: number
    score: number
  }
  const candidates: Candidate[] = []

  for (let i = 1; i < bunches.length; i++) {
    const subGroup = bunches[i]!
    const subCenter = centroid(subGroup)

    // Skip pockets delegated to the cooperative Wingman in Brace mode.
    if (delegatedStrayCenter && distance(subCenter, delegatedStrayCenter) * metresPerUnit < 45)
      continue

    // Never try to fetch an animal sitting inside an exclusion hazard; road_guard handles hazards.
    if (exclusions.some(r => pointInRing(subCenter, r)))
      continue

    // Never push lead animals BACKWARD when they are already ahead on the
    // destination block (or striding ahead toward the gate). During initial
    // paddock gather or when a detached pocket sits far off to the flank on
    // origin (`>= 52 m` laterally), gather it cleanly back into the main body.
    const onDest = destination ? pointInRing(subCenter, destination) : false
    const onOrigin = origin ? pointInRing(subCenter, origin) : false
    const aheadM = dot(sub(subCenter, mainCenter), heading) * metresPerUnit
    const lateralOffM = Math.abs(cross(sub(subCenter, mainCenter), heading)) * metresPerUnit
    if (onDest || (!initialGathering && aheadM > 22 && lateralOffM < 52))
      continue

    // Shortest edge-to-edge gap between this detached pocket and the main body.
    let edgeGapM = Number.POSITIVE_INFINITY
    for (const s of subGroup) {
      for (const m of mainBody)
        edgeGapM = Math.min(edgeGapM, distance(s, m) * metresPerUnit)
    }

    const behindM = -dot(sub(subCenter, mainCenter), heading) * metresPerUnit
    const detached = edgeGapM >= 34
      || (initialGathering && onOrigin && edgeGapM >= 22)
      || (onOrigin && mainOnDestShare >= 0.65 && edgeGapM >= 22)
    if (!detached)
      continue

    // Hysteresis bonus for finishing the pocket we already committed to;
    // otherwise favour pockets behind the mob and closer to the aircraft.
    const stickBonus = prevTarget && distance(subCenter, prevTarget) * metresPerUnit < 45 ? 120 : 0
    const droneDistM = distance(drone, subCenter) * metresPerUnit
    const sizeBonus = Math.min(subGroup.length * 6, 30)
    const score = stickBonus + sizeBonus + Math.max(0, behindM) * 0.4 - droneDistM * 0.35
    candidates.push({ points: subGroup, center: subCenter, edgeGapM, score })
  }

  if (candidates.length === 0)
    return null

  candidates.sort((a, b) => b.score - a.score)
  let chosen = candidates[0]!

  // Multi-pocket look-back sweep: if another candidate sits on the same flank
  // roughly between a further pocket and the main body, start at the furthest
  // pocket and sweep right through the intermediate pocket in one graceful arc!
  const strayOnOrigin = origin ? pointInRing(chosen.center, origin) : false
  let rejoinTarget = (destination && gate && mainOnDestShare >= 0.70 && strayOnOrigin)
    ? gate
    : mainCenter
  let lookBackChained = false

  if (candidates.length >= 2) {
    for (let k = 1; k < candidates.length; k++) {
      const other = candidates[k]!
      const toMainA = sub(rejoinTarget, chosen.center)
      const toMainB = sub(rejoinTarget, other.center)
      const distA = length(toMainA) * metresPerUnit
      const distB = length(toMainB) * metresPerUnit
      const betweenM = distance(chosen.center, other.center) * metresPerUnit
      const maxChainGapM = initialGathering ? 360 : 120
      if (betweenM < maxChainGapM) {
        if (distA > distB + 18 && dot(normalise(sub(other.center, chosen.center)), normalise(toMainA)) > 0.55) {
          rejoinTarget = other.center
          lookBackChained = true
          break
        }
        if (distB > distA + 18 && dot(normalise(sub(chosen.center, other.center)), normalise(toMainB)) > 0.55 && (!prevTarget || distance(other.center, prevTarget) * metresPerUnit < 55)) {
          rejoinTarget = chosen.center
          chosen = other
          lookBackChained = true
          break
        }
      }
    }
  }

  // Fence-corner check: detect if the stray pocket sits within 36 m of two
  // orthogonal boundaries (a paddock corner) so the dog uses peel-and-draw.
  let inCorner = false
  if (origin && origin.length >= 3) {
    const probe = 36 / metresPerUnit
    let outsideDirs = 0
    for (const [dx, dy] of [[probe, 0], [-probe, 0], [0, probe], [0, -probe]] as [number, number][]) {
      if (!pointInRing(vec(chosen.center.x + dx, chosen.center.y + dy), origin))
        outsideDirs++
    }
    inCorner = outsideDirs >= 2
  }

  return {
    strayCenter: chosen.center,
    strayPoints: chosen.points,
    mainBody,
    mainCenter,
    rejoinTarget,
    inCorner,
    lookBackChained,
  }
}

/**
 * Compute dynamic balance-point bias from the leading 30% of active animals'
 * actual heading vector (`leadHeading`), catching front-end drift before the
 * flock swings off the corridor.
 */
function leadHeadingBalanceBiasRad(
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
function mobRearAngularSpanRad(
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
function detectGatePostLeak(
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
function maxJuvenileSeparationM(tracks: Track[], metresPerUnit: number): number {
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
function flankWearingBiasRad(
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
function steerAround(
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
function avoidFencePinning(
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

/** Slant range from the aircraft to the nearest animal, in metres. */
function slantRangeM(tracks: Track[], drone: Vec, altitudeM: number, metresPerUnit: number): {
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
function enforceStandoffBarrier(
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
function orbitOutsideMob(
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

export function command(view: PilotView, envelope: Envelope, memory: PilotMemory): PilotCommand {
  const dt = Math.max(view.tickSeconds, 1e-3)
  const { tracks, corridor, exclusions, metresPerUnit } = view
  const animals = tracks.map(track => track.position)
  const middle = centroid(animals)

  memory.elapsedSeconds += dt

  // Terrain-slope welfare adjustments:
  // Downhill grades (> 5 deg downhill) tighten safe walk pace and widen
  // standoff to prevent slips/hoof trauma; steep uphill slows target pace.
  const slopeDeg = view.terrainSlopeDeg ?? 0
  const downhillFactor = slopeDeg < -5 ? clamp((-slopeDeg - 5) / 10, 0, 1) : 0
  const uphillFactor = slopeDeg > 5 ? clamp((slopeDeg - 5) / 12, 0, 1) : 0
  const bendDeg = upcomingCorridorBendDeg(corridor, middle)
  const cornerBendFactor = bendDeg > 45 ? clamp((bendDeg - 45) / 110, 0, 0.18) : 0
  const effectiveMaxWalkMs = envelope.maxMobSpeedMs * (1 - 0.25 * downhillFactor - 0.15 * uphillFactor - cornerBendFactor)
  const slopeStandoffBonusM = envelope.minStandoffM * 0.20 * downhillFactor

  // Altitude-sheared wind, dust-safe downwash floor, camera FOV floor, and
  // thermal-crossover uncertainty inflation.
  const effectiveWindMs = view.windMs ? windAtAltitudeMs(view.windMs, view.altitudeM) : undefined
  const shearMaxAltM = maxShearSafeAltitudeM(view.windMs, envelope.maxWindMs, envelope.maxAltitudeM, envelope.minAltitudeM)
  const dustMinAltM = minDownwashSafeAltitudeM(Boolean(view.dryDustyGround))
  const mobSpanM = animals.length > 1
    ? animals.reduce((r, a) => Math.max(r, distance(a, middle) * metresPerUnit), 0) * 2
    : 0
  const fovMinAltM = view.cameraFovDeg != null
    ? minObservationAltitudeM(mobSpanM, Math.max(distance(view.drone, middle) * metresPerUnit, 20), view.cameraFovDeg, shearMaxAltM)
    : 0
  const thermalSigmaM = thermalContrastSigmaM(view.ambientTempC, view.sunElevationRad)
  const weatherPerception = perceptionDegradationFromWeather(view.perceptionWeather)
  const airspaceObstacles = view.airspaceObstacles ?? []

  // 2D terrain ridge clearance: when the drone sits over higher ground than
  // the mob, raise its datum-referenced working floor by the ridge elevation
  // delta so true AGL over hill crests never dips below the envelope floor.
  const terrainRidgeClearanceM = (view.terrainFeatures && view.terrainFeatures.length > 0)
    ? Math.max(
        0,
        elevationAtM(view.drone, metresPerUnit, view.terrainFeatures)
        - elevationAtM(middle, metresPerUnit, view.terrainFeatures),
      )
    : 0

  // 3D vertical airspace obstacle clearance floor: if the aircraft is within
  // lateral approach range of a power line or tall canopy, raise the working
  // altitude floor smoothly above `maxHeightM + 11 m` so it clears safely overhead.
  let obstacleAltFloorM = 0
  for (const obs of airspaceObstacles) {
    const bufferM = (obs.clearanceM ?? 14) + 22
    if (distanceToNearestRing(view.drone, [obs.ring]) * metresPerUnit < bufferM)
      obstacleAltFloorM = Math.max(obstacleAltFloorM, obs.maxHeightM + 11)
  }

  memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM + slopeStandoffBonusM)
  memory.sessionMinAltitudeM = Math.min(
    shearMaxAltM,
    Math.max(memory.sessionMinAltitudeM, envelope.minAltitudeM + terrainRidgeClearanceM, dustMinAltM, fovMinAltM, obstacleAltFloorM),
  )

  // Track per-animal confirmed immobility: only write off an animal as
  // downed/lame if it stays completely motionless (< 0.14 m/s) for >= 16 s
  // WHILE the aircraft is genuinely inside active working range (< 64 m slant)
  // and NOT merely flying a wide high outrun cast around it.
  const toMs = metresPerUnit / dt
  const mobMovingNow = view.mobSpeedMs >= 0.22 || (memory.phase === 'gather_subgroup' && memory.gatherWasAligned)
  const inOutrunCast = memory.phase === 'gather_subgroup' && !memory.gatherWasAligned
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!
    if (t.id == null)
      continue
    const spdMs = length(t.velocity) * toMs
    const gM = distance(t.position, view.drone) * metresPerUnit
    const sM = Math.sqrt(gM * gM + view.altitudeM * view.altitudeM)
    if (spdMs >= 0.24) {
      memory.immobileAttemptSeconds.delete(t.id)
      memory.confirmedImmobileIds.delete(t.id)
    }
    else if (!inOutrunCast && spdMs < 0.14 && sM < 64 && mobMovingNow) {
      const nextSec = (memory.immobileAttemptSeconds.get(t.id) ?? 0) + dt
      memory.immobileAttemptSeconds.set(t.id, nextSec)
      if (nextSec >= 16)
        memory.confirmedImmobileIds.add(t.id)
    }
  }

  const confirmedImmobileSet = new Set<number>()
  for (let i = 0; i < tracks.length; i++) {
    const id = tracks[i]!.id
    if (id != null && memory.confirmedImmobileIds.has(id))
      confirmedImmobileSet.add(i)
  }
  const activeAnimals = confirmedImmobileSet.size > 0
    ? animals.filter((_, i) => !confirmedImmobileSet.has(i))
    : animals
  const activeMiddle = activeAnimals.length > 0 ? centroid(activeAnimals) : middle

  // Compute true forward velocity along the corridor (using active herd).
  const mobVelMs = memory.prevCentroid
    ? scale(sub(activeMiddle, memory.prevCentroid), metresPerUnit / dt)
    : vec(0, 0)
  memory.prevCentroid = activeMiddle

  const windBonusM = windAcousticStandoffBonusM(view.drone, activeMiddle, effectiveWindMs)
  const uncertaintySigmaM = (view.uncertaintySigmaM ?? 0) + thermalSigmaM + weatherPerception.uncertaintySigmaM

  // Distress & ethological state assessment.
  const [curWx, curWy] = corridor.points[Math.min(memory.legIndex, corridor.points.length - 1)] ?? [activeMiddle.x, activeMiddle.y]
  const curCorridorDir = normalise(sub(vec(curWx, curWy), activeMiddle))
  const feedAttractors = (view.attractors ?? []).filter(a => a.kind === 'feed').map(a => a.position)
  const distress = assessDistress(tracks, metresPerUnit, dt, {
    maxWalkMs: effectiveMaxWalkMs,
    boltSpeedMs: envelope.boltSpeedMs,
    drone: view.drone,
    altitudeM: view.altitudeM,
    flightZoneM: Math.max(memory.observedFlightZoneM, envelope.minStandoffM * 2.6),
    corridorHeading: (curCorridorDir.x !== 0 || curCorridorDir.y !== 0) ? curCorridorDir : undefined,
    gate: view.gate,
    feedAttractors: feedAttractors.length > 0 ? feedAttractors : undefined,
    persistentStress: memory.persistentStress,
  })

  const { slantM: closestApproachM, nearestIndex } = slantRangeM(tracks, view.drone, view.altitudeM, metresPerUnit)
  const nearestAnimalPos = nearestIndex >= 0 ? tracks[nearestIndex]!.position : activeMiddle

  // Acoustic propagation uses surface wind; rotor airspeed drag uses wind
  // sheared to the aircraft's altitude AGL.
  const currentAcoustic: AcousticState = {
    horizontalVelMs: memory.velocityMs,
    verticalVelMs: memory.verticalVelMs,
    accelMs2: memory.prevAccelMs2,
    windMs: view.windMs,
    speakerSpl1mDb: memory.speakerActiveSeconds > 0 ? 74 : 0,
    surface: view.surface,
  }
  const currentSplDb = receivedSplDb(
    view.drone,
    view.altitudeM,
    nearestAnimalPos,
    metresPerUnit,
    currentAcoustic,
  )
  const perceivedSplDb = view.species
    ? livestockPerceivedSplDb(currentSplDb, view.species, effectiveWindMs ? length(effectiveWindMs) : 0)
    : currentSplDb

  // Check for human, herding dog, vehicle, or bedded fawn/wildlife deconfliction.
  const obstacles = view.obstacles ?? []
  const humanOrDogNearby = obstacles.some(o =>
    (o.kind === 'human' || o.kind === 'dog')
    && (distance(o.position, middle) * metresPerUnit < 115 || distance(o.position, view.drone) * metresPerUnit < 115),
  )
  const vehicleNearby = obstacles.some(o =>
    o.kind === 'vehicle' && distance(o.position, middle) * metresPerUnit < 95,
  )
  // Convert any bedded fawn/wildlife obstacle into a temporary exclusion ring
  // so the mob is smoothly steered around it.
  const wildlifeRings: Ring[] = obstacles
    .filter(o => o.kind === 'fawn' || o.kind === 'wildlife')
    .map((o) => {
      const r = 18 / metresPerUnit
      return [
        [o.position.x - r, o.position.y - r],
        [o.position.x + r, o.position.y - r],
        [o.position.x + r, o.position.y + r],
        [o.position.x - r, o.position.y + r],
      ]
    })
  const activeExclusions = wildlifeRings.length > 0 ? [...exclusions, ...wildlifeRings] : exclusions

  // Advance waypoints (tail-aware at gates).
  const arriveRadius = ARRIVE_RADIUS_M / metresPerUnit
  const last = corridor.points.length - 1
  while (memory.legIndex < last) {
    const [wx, wy] = corridor.points[memory.legIndex]!
    const wp = vec(wx, wy)
    const isGateLeg = view.gate != null && distance(wp, view.gate) * metresPerUnit < 20
    const legHeading = normalise(sub(wp, activeMiddle))

    if (isGateLeg) {
      const tailRef = tailPercentilePoint(animals, activeMiddle, legHeading, confirmedImmobileSet, 0.08)
      const tailNearOrPast = distance(tailRef, wp) <= arriveRadius * 1.15
        || (view.destination != null && pointInRing(tailRef, view.destination))
      if (!tailNearOrPast)
        break
    }
    else if (distance(activeMiddle, wp) > arriveRadius) {
      break
    }

    memory.legIndex++
  }

  const [tx, ty] = corridor.points[Math.min(memory.legIndex, last)] ?? [activeMiddle.x, activeMiddle.y]
  const target = vec(tx, ty)

  const rawHeading = normalise(sub(target, activeMiddle))
  const fallbackHeading = rawHeading.x === 0 && rawHeading.y === 0
    ? (() => {
        const awayFromMob = normalise(sub(activeMiddle, view.drone))
        return awayFromMob.x === 0 && awayFromMob.y === 0 ? vec(0, -1) : awayFromMob
      })()
    : rawHeading
  const corridorProgressMs = dot(mobVelMs, fallbackHeading)

  // Front-vs-rear accordion compression & lead-shoulder lateral drift.
  const { frontVelMs, rearVelMs, frontLateralDriftM } = herdFrontRearKinematics(
    tracks,
    activeMiddle,
    fallbackHeading,
    target,
    metresPerUnit,
    dt,
    confirmedImmobileSet,
  )
  const accordionCompressing = !((memory.initialSpreadM ?? 0) > 175 && memory.phase === 'gather_subgroup')
    && rearVelMs > frontVelMs + 0.34
    && frontVelMs < 0.35

  // Empirical flight-zone discovery.
  if (
    memory.observedFlightZoneM === 0
    && corridorProgressMs >= 0.35
    && distress.ratio <= envelope.maxDistressRatio
    && Number.isFinite(closestApproachM)
  ) {
    memory.observedFlightZoneM = Number(closestApproachM.toFixed(1))
  }

  // Destination arrival & leader-follow release detection (counted on active
  // animals so healthy stragglers are never left behind, while genuinely
  // confirmed immobile/downed animals do not block completion).
  const onDestCount = view.destination
    ? activeAnimals.filter(animal => pointInRing(animal, view.destination!)).length
    : 0
  const activeOnOriginCount = view.origin
    ? activeAnimals.filter(animal => pointInRing(animal, view.origin!)).length
    : 0
  const onDestination = onDestCount / Math.max(activeAnimals.length, 1)

  if (
    !memory.leaderFollowTriggered
    && view.destination
    && onDestCount >= 3
    && onDestination < 0.35
  ) {
    // First few leaders stepped through the gate: briefly hold steady pressure
    // so the rest follow naturally via social attraction.
    memory.leaderFollowTriggered = true
    memory.leaderFollowPauseSeconds = 5
  }
  else if (memory.leaderFollowPauseSeconds > 0) {
    memory.leaderFollowPauseSeconds = Math.max(0, memory.leaderFollowPauseSeconds - dt)
  }

  let arrived = false
  if (view.destination) {
    if (onDestination >= ARRIVED_FULL_SHARE) {
      // A real stockdog does not call off while the tail is still 1 m inside
      // the gate mouth; walk the mob clear of the gatepost throat so a farmer
      // can shut the gate cleanly without stock drifting back out.
      const hasTimeForClearance = view.driveMinutes < envelope.maxDriveMinutes * 0.85
      if (view.gate && hasTimeForClearance && activeAnimals.length > 0) {
        const destCenter = ringCentroid(view.destination)
        const intoBlock = normalise(sub(destCenter, view.gate))
        const desiredMobClearM = clamp(distance(destCenter, view.gate) * metresPerUnit * 0.52, 30, 82)
        const desiredTailClearM = desiredMobClearM * 0.65
        const mobClearM = dot(sub(activeMiddle, view.gate), intoBlock) * metresPerUnit
        let tailClearM = Number.POSITIVE_INFINITY
        for (const a of activeAnimals)
          tailClearM = Math.min(tailClearM, dot(sub(a, view.gate), intoBlock) * metresPerUnit)

        const defensiveClear = memory.defensiveMobDetected && tailClearM >= 30
        if ((mobClearM >= desiredMobClearM && tailClearM >= desiredTailClearM) || defensiveClear) {
          arrived = true
        }
        else {
          memory.tailFinishSeconds += dt
          const clearCapSec = memory.defensiveMobDetected ? 12 : 60
          if (memory.tailFinishSeconds >= clearCapSec)
            arrived = true
        }
      }
      else {
        arrived = true
      }
    }
    else if (onDestination >= ARRIVED_MIN_SHARE) {
      memory.tailFinishSeconds += dt
      const timeAlmostUp = view.driveMinutes >= envelope.maxDriveMinutes - 0.15
      const allOffOriginAndAlmostDone = activeOnOriginCount === 0
        && onDestination >= 0.99
        && memory.tailFinishSeconds >= 24
        && corridorProgressMs < 0.12
      if (memory.tailFinishSeconds >= MAX_TAIL_FINISH_SECONDS || timeAlmostUp || allOffOriginAndAlmostDone)
        arrived = true
    }
    else {
      memory.tailFinishSeconds = 0
    }
  }
  else {
    arrived = memory.legIndex >= last && distance(activeMiddle, target) <= arriveRadius
  }

  // Water-trough drinking grace (up to 18 s if herd stops calmly at water).
  const atWater = (view.attractors ?? []).some(a =>
    a.kind === 'water' && distance(a.position, middle) * metresPerUnit < 28,
  )
  const drinkingGrace = atWater && view.mobSpeedMs < 0.35 && memory.waterPauseSeconds < 18
  if (drinkingGrace)
    memory.waterPauseSeconds += dt

  // Perception-dropout ratio.
  const missingHeadRatio = view.expectedHead && view.expectedHead > 0
    ? clamp(1 - tracks.length / view.expectedHead, 0, 1)
    : 0

  // Compute early breakaway intercept BEFORE computing agitation so 1 to 3
  // stubborn animals trotting away from a distant drone (> 1.45x standoff)
  // toward flank grass are calmly headed off rather than triggering a false
  // drone-panic backoff loop that lets them split unchecked.
  const earlyBreakaway = !view.braceHold
    ? findBreakaway(tracks, activeMiddle, fallbackHeading, confirmedImmobileSet, view.destination, activeExclusions, metresPerUnit, dt)
    : null
  const isBreakawayOnlyNotDronePanic = earlyBreakaway != null
    && distress.ratio <= envelope.maxDistressRatio
    && closestApproachM >= envelope.minStandoffM * 1.34
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.56
    && distress.startleRatio < 0.14
    && distress.approachingDroneIndices.length === 0
    && currentSplDb < envelope.maxReceivedSplDb - 1.5

  // Agitation score.
  // During calm stray-pocket gathers (initial paddock gather or fetching a
  // detached pocket back to company), a few strays voluntarily trotting to
  // rejoin the herd raises p90SpeedMs without distress or bolting; soften the
  // p90 trigger slightly while keeping hard bolting and distress guards intact.
  const postGatherRejoinGrace = memory.gatherCompletedAtSec != null
    && (memory.elapsedSeconds - memory.gatherCompletedAtSec) <= 45
  const calmPostGatherStrayTrot = postGatherRejoinGrace
    && distress.bolting <= 3
    && distress.ratio === 0
    && distress.startleRatio < 0.10
    && distress.peak < 0.60
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.64
    && currentSplDb < envelope.maxReceivedSplDb - 4
  const calmStrayRejoin = (memory.phase === 'gather_subgroup' || memory.initialGatherComplete === false || postGatherRejoinGrace)
    && distress.bolting === 0
    && distress.ratio <= envelope.maxDistressRatio * 0.5
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.65
    && distress.peak < 0.72
  const calmRearCatchup = distress.bolting === 0
    && distress.ratio === 0
    && distress.startleRatio < 0.10
    && distress.peak < 0.58
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.56
    && closestApproachM >= envelope.minStandoffM * 1.35
  const p90WalkFactor = calmPostGatherStrayTrot ? 2.35 : calmStrayRejoin ? 1.85 : calmRearCatchup ? 1.55 : 1.35
  const calmFarMob = closestApproachM > envelope.minStandoffM * 1.5 && view.mobSpeedMs < effectiveMaxWalkMs * 0.5
  const distressEaseRatio = envelope.maxDistressRatio * (calmFarMob ? 0.88 : TOO_FAST)
  const crushShare = tracks.length > 0 ? distress.crushCount / tracks.length : 0
  const fenceBounceDuringGather = memory.phase === 'gather_subgroup'
    && closestApproachM >= envelope.minStandoffM * 1.42
    && distress.ratio === 0
    && distress.peak < 0.62
  const agitation = Math.max(
    distress.ratio / Math.max(distressEaseRatio, 1e-6) * EASE_AT,
    view.mobSpeedMs / Math.max(effectiveMaxWalkMs, 1e-6) * EASE_AT / TOO_FAST,
    distress.p90SpeedMs / Math.max(effectiveMaxWalkMs * p90WalkFactor, 1e-6) * EASE_AT / TOO_FAST,
    !isBreakawayOnlyNotDronePanic && distress.peak >= 0.75 ? EASE_AT * 1.15 : 0,
    distress.startleRatio >= 0.16 ? EASE_AT * 1.55 : 0,
    distress.millingIndex >= 0.68 && corridorProgressMs < 0.25 && (distress.peak >= 0.22 || distress.ratio > 0 || distress.crushCount > 0) ? EASE_AT * 1.15 : 0,
    distress.crushCount >= 4 && crushShare >= 0.08 ? EASE_AT * 1.4 : 0,
    distress.juvenileSeparated ? EASE_AT * 1.5 : 0,
    (!fenceBounceDuringGather && distress.approachingDroneIndices.length > 0) ? EASE_AT * 1.35 : 0,
    distress.frozenIndices.length >= Math.max(2, Math.ceil(tracks.length * 0.12)) ? EASE_AT * 1.1 : 0,
    (memory.breaches.split ?? 0) > 2 ? EASE_AT * 1.25 : 0,
    (envelope.maxReceivedSplDb >= 50 ? Math.max(currentSplDb, perceivedSplDb - 2.0) : currentSplDb) > envelope.maxReceivedSplDb - 1.2 ? EASE_AT * 1.2 : 0,
  )

  const easing = agitation > EASE_AT
  const isMobDistressEase = easing && !(
    distress.approachingDroneIndices.length > 0
    && distress.ratio <= envelope.maxDistressRatio * TOO_FAST
    && view.mobSpeedMs <= effectiveMaxWalkMs * TOO_FAST
    && distress.peak < 0.78
    && distress.startleRatio < 0.16
  )

  if (easing) {
    if (isMobDistressEase && !memory.inEaseEpisode) {
      memory.inEaseEpisode = true
      memory.easeOffs++
      memory.sessionMinStandoffM = Math.min(
        envelope.minStandoffM * 1.45,
        memory.sessionMinStandoffM + envelope.minStandoffM * 0.04,
      )
      // On genuine individual distress (spooked flighty animals), step the
      // working altitude floor up decisively so the aircraft climbs clear,
      // while capping the persistent floor so a calm stalled herd can still be
      // gently re-contacted once settled.
      const isMidGateLocalizedSqueeze = memory.phase === 'gate_pace'
        && distress.ratio <= envelope.maxDistressRatio
        && distress.startleRatio < 0.15
      const altBump = isMidGateLocalizedSqueeze
        ? 10.0
        : (distress.peak >= 0.72 || distress.ratio > envelope.maxDistressRatio * 0.5 ? 28.0 : 9.0)
      const workingAltFloorCap = Math.min(shearMaxAltM * 0.75, Math.max(envelope.minAltitudeM + 30, 56))
      memory.sessionMinAltitudeM = Math.min(
        workingAltFloorCap,
        memory.sessionMinAltitudeM + altBump,
      )
      if (view.driveMinutes < 1.2 && distress.ratio >= 0.05 && closestApproachM >= envelope.minStandoffM * 1.85) {
        memory.flightyMobDetected = true
        memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, Math.min(shearMaxAltM * 0.78, Math.max(envelope.minAltitudeM + 34, 54)))
      }
    }
    memory.agitatedTicks += dt
    if (isMobDistressEase)
      memory.totalAgitatedSeconds += dt
    memory.calmStreakSeconds = 0
    memory.idealWalkSeconds = 0
  }
  else {
    memory.agitatedTicks = Math.max(0, memory.agitatedTicks - dt)
    const trulyCalm = agitation <= EASE_AT * 0.85
      && distress.ratio <= envelope.maxDistressRatio * 0.5
      && distress.peak < 0.62
      && distress.approachingDroneIndices.length === 0
      && distress.startleRatio < 0.10
      && closestApproachM >= envelope.minStandoffM
    if (trulyCalm)
      memory.calmStreakSeconds += dt
    else
      memory.calmStreakSeconds = Math.max(0, memory.calmStreakSeconds - dt * 0.5)

    if (memory.calmStreakSeconds >= 6)
      memory.inEaseEpisode = false

    // After sustained calm (`>= 18 s`) with sluggish mob pace (`< 0.34 m/s`),
    // gently relax a previously ratcheted working-altitude floor back toward
    // the envelope's normal working floor so an early transient climb does not
    // starve pressure for the rest of the move. If a large mob already revealed
    // flighty individuals, keep an elevated protective floor (`minAlt + 20 m`)
    // so we never dive back into their flight zone mid-drive.
    const relaxFloorM = memory.flightyMobDetected
      ? Math.max(envelope.minAltitudeM + 34, 54)
      : memory.defensiveMobDetected
        ? Math.max(envelope.minAltitudeM + 26, 46)
        : envelope.minAltitudeM
    if (
      memory.calmStreakSeconds >= 18
      && view.mobSpeedMs < 0.34
      && memory.sessionMinAltitudeM > relaxFloorM
    ) {
      memory.sessionMinAltitudeM = Math.max(
        relaxFloorM,
        memory.sessionMinAltitudeM - 0.55 * dt,
      )
    }
    if (
      (memory.initialSpreadM ?? 0) > 220
      && animals.length <= 60
      && memory.initialGatherComplete === true
      && view.driveMinutes >= 8
      && memory.calmStreakSeconds >= 10
      && distress.peak < 0.25
      && !memory.flightyMobDetected
      && memory.standoffMultiple > 1.25
    ) {
      memory.standoffMultiple = Math.max(1.25, memory.standoffMultiple - 0.04 * dt)
    }
  }

  // Evaluate hard welfare envelope limits.
  const agitatedFraction = memory.elapsedSeconds > 0
    ? memory.totalAgitatedSeconds / memory.elapsedSeconds
    : 0

  // Closed-gate verification: never drive stock into a latched or blocked gate.
  let gateClosedBreach: Breach | null = null
  if (view.gateStatus === 'closed') {
    gateClosedBreach = {
      kind: 'gate_closed',
      reason: 'The gate between blocks is closed; stopping immediately before applying pressure.',
    }
  }
  else if (view.gateStatus === 'unverified' && view.gate && onDestCount === 0) {
    const frontNearGate = animals.some(a => distance(a, view.gate!) * metresPerUnit < 14)
    if (frontNearGate && corridorProgressMs < 0.08)
      memory.suspectedClosedGateSeconds += dt
    else
      memory.suspectedClosedGateSeconds = Math.max(0, memory.suspectedClosedGateSeconds - dt)

    if (memory.suspectedClosedGateSeconds >= 45) {
      gateClosedBreach = {
        kind: 'gate_closed',
        reason: 'Lead animals stood against an unverified gate for 45 seconds without crossing; stopping for a gate check.',
      }
    }
  }

  // Initial paddock-gather latch: if the mob starts already gathered (`>= 75%`
  // in one main body AND compact `<= 115 m` radius, not strung out 350 m along
  // a fence), split protection is armed immediately from tick 0. If it starts
  // naturally dispersed or ribboned across the origin grazing block, stay in
  // initial gather until `>= 88%` are merged and compact.
  const splitReachUnits = (envelope.minStandoffM * 2.4) / metresPerUnit
  const activeBunches = groups(activeAnimals, splitReachUnits)
  const largestActiveBunch = activeBunches.reduce((best, b) => Math.max(best, b.length), 0)
  const activeTogether = activeAnimals.length === 0 ? 1 : largestActiveBunch / activeAnimals.length
  const activeSpreadM = activeAnimals.reduce((r, a) => Math.max(r, distance(a, activeMiddle) * metresPerUnit), 0)
  const compactRadiusM = Math.max(72, 26 + Math.sqrt(Math.max(activeAnimals.length, 1)) * 6.5)
  const wideInitial = (memory.initialSpreadM ?? 0) > 175
  if (memory.initialGatherComplete === undefined) {
    memory.initialSpreadM = activeSpreadM
    memory.initialGatherComplete = activeTogether >= 0.75 && activeSpreadM <= compactRadiusM
  }
  else if (
    !memory.initialGatherComplete
    && !easing
    && (
      (activeTogether >= 0.92 && activeSpreadM <= compactRadiusM)
      || (wideInitial && activeTogether >= 0.999 && activeSpreadM <= Math.max(compactRadiusM, 98))
    )
  ) {
    memory.initialGatherComplete = true
    memory.gatherCompletedAtSec = memory.elapsedSeconds
    // Post-gather transition cushion: after winding close to push 3 to 5 strays,
    // step back gently off the 1.0 floor before driving the reunited herd so it
    // transitions calmly without stalling or surging.
    memory.standoffMultiple = wideInitial
      ? clamp(memory.standoffMultiple, 1.12, 1.28)
      : Math.max(memory.standoffMultiple, activeSpreadM <= 180 ? 1.44 : 1.26)
    memory.gatherAnchorCenter = null
  }
  const widePaddockGather = (memory.initialSpreadM ?? 0) > 175

  const suppressSplitDuringInitialGather = !memory.initialGatherComplete
    || memory.phase === 'gather_subgroup'
    || (memory.gatherTargetCenter != null && (memory.phase === 'soft_backoff' || memory.phase === 'hold_settle' || memory.phase === 'freeze_yield'))

  const envelopeAbort = assess(
    {
      closestApproachM,
      distressRatio: distress.ratio,
      mobSpeedMs: view.mobSpeedMs,
      p90SpeedMs: distress.p90SpeedMs,
      driveMinutes: view.driveMinutes,
      animals,
      exclusions,
      metresPerUnit,
      tickSeconds: dt,
      receivedSplDb: currentSplDb,
      easeOffs: memory.easeOffs,
      agitatedFraction,
      crushCount: distress.crushCount,
      juvenileSeparated: distress.juvenileSeparated,
      missingHeadRatio,
      suppressSplitDuringInitialGather,
      precomputedSplitBunches: confirmedImmobileSet.size === 0 ? activeBunches : undefined,
    },
    envelope,
    memory.breaches,
  )
  const batteryRthBreach: Breach | null = (
    view.batteryPct != null
    && view.rthReservePct != null
    && view.batteryPct <= view.rthReservePct
  )
    ? {
        kind: 'battery_rth',
        reason: `Battery reached ${view.batteryPct.toFixed(0)}% (wind-adjusted RTH reserve ${view.rthReservePct.toFixed(0)}%); climbing clear for safe return to home.`,
      }
    : null
  const abort = gateClosedBreach ?? batteryRthBreach ?? envelopeAbort

  // Wind component toward the nearest animal for noise-bounded climb.
  const toNearestDir = normalise(sub(nearestAnimalPos, view.drone))
  const windTowardAnimalMs = view.windMs ? dot(view.windMs, toNearestDir) : 0
  const urgentYieldClimb = (
    memory.phase === 'freeze_yield'
    || memory.phase === 'soft_backoff'
    || (memory.phase === 'hold_settle' && view.altitudeM < memory.sessionMinAltitudeM - 1)
  )
  const defensiveApproach = distress.approachingDroneIndices.length > 0
  if (defensiveApproach && memory.phase !== 'gather_subgroup') {
    memory.defensiveMobDetected = true
    // Learn the protective animal's personal challenge boundary (~56 m slant) on
    // first warning: hold an elevated working floor + wider standoff so she
    // stays calm with the herd instead of repeatedly stepping out to challenge.
    memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, Math.min(shearMaxAltM * 0.72, Math.max(envelope.minAltitudeM + 26, 46)))
    memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM * 1.44)
  }
  const safeDefensiveMargin = defensiveApproach && closestApproachM > envelope.minStandoffM + 14
  const quietTargetSplDb = envelope.maxReceivedSplDb - (
    defensiveApproach
      ? (safeDefensiveMargin ? 8.2 : 1.0)
      : urgentYieldClimb
        ? (closestApproachM > envelope.minStandoffM + 14 ? 7.8 : 4.2)
        : (envelope.maxReceivedSplDb >= 50 ? 7.8 : 6.5)
  )
  const nearImmobilePreview = [...confirmedImmobileSet].some(
    idx => distance(tracks[idx]!.position, view.drone) * metresPerUnit < envelope.minStandoffM * 2.2,
  )
  const wideRearReposition = widePaddockGather
    && memory.initialGatherComplete === true
    && (memory.phase === 'probe' || memory.phase === 'drive')
    && dot(normalise(sub(activeMiddle, view.drone)), fallbackHeading) < 0.35
  const wideOutrunClimb = widePaddockGather
    && ((memory.phase === 'gather_subgroup' && !memory.gatherWasAligned) || wideRearReposition)
    && closestApproachM >= 40
    && currentSplDb < envelope.maxReceivedSplDb - 8.2
  const climbCeilingMs = defensiveApproach
    ? (safeDefensiveMargin ? Math.min(envelope.maxClimbRateMs, 0.55) : envelope.maxClimbRateMs)
    : memory.phase === 'hold_settle'
      ? Math.min(envelope.maxClimbRateMs, 0.34)
      : urgentYieldClimb
        ? (closestApproachM > envelope.minStandoffM + 14 ? Math.min(envelope.maxClimbRateMs, 0.52) : Math.min(envelope.maxClimbRateMs, 0.85))
        : wideOutrunClimb
          ? Math.min(envelope.maxClimbRateMs, 0.34)
          : nearImmobilePreview
            ? Math.min(envelope.maxClimbRateMs, 0.22)
            : memory.phase === 'gate_pace'
              ? Math.min(envelope.maxClimbRateMs, envelope.maxReceivedSplDb <= 47 ? 0.05 : 0.24)
              : (memory.phase === 'gather_subgroup' && closestApproachM < 48)
                  ? Math.min(envelope.maxClimbRateMs, 0.24)
                  : envelope.maxReceivedSplDb < 50
                    ? Math.min(envelope.maxClimbRateMs, (windTowardAnimalMs > 1.5 ? 0.05 : 0.22))
                    : Math.min(envelope.maxClimbRateMs, 0.44)
  const quietClimbCap = maxQuietClimbRateMs(
    closestApproachM,
    memory.velocityMs,
    envelope.maxAccelMs2 * (safeDefensiveMargin ? 0.22 : 0.5),
    quietTargetSplDb,
    climbCeilingMs,
    windTowardAnimalMs,
    undefined,
    envelope.maxReceivedSplDb < 50
      ? ((memory.phase === 'gate_pace' || windTowardAnimalMs > 1.5) && envelope.maxReceivedSplDb <= 47 ? 0.04 : 0.10)
      : (defensiveApproach || urgentYieldClimb || (!nearImmobilePreview && memory.phase !== 'gate_pace' && !(memory.phase === 'gather_subgroup' && closestApproachM < 48))) ? 0.35 : 0.14,
    effectiveWindMs,
  )

  // Check wide-outrun road-intercept need, gate-balking, and gatherable subgroups.
  const hazardRisk = hazardInterceptCheck(tracks, exclusions, metresPerUnit, dt)
  const needsRoadGuard = hazardRisk.minTimeS < 14 && hazardRisk.animalPos != null && hazardRisk.hazardRing != null

  const nearGate = view.gate != null && distance(activeMiddle, view.gate) * metresPerUnit < 80
  const atGateMouth = view.gate != null && distance(activeMiddle, view.gate) * metresPerUnit < 48
  if (atGateMouth && !easing && corridorProgressMs < 0.14 && view.mobSpeedMs < 0.35)
    memory.gateBalkSeconds += dt
  else
    memory.gateBalkSeconds = Math.max(0, memory.gateBalkSeconds - dt * 2)

  // Border Collie stray & pocket detection (active throughout the move,
  // including near gates and hazard paddocks, with look-back sweep and corner peel).
  const dogStyle = dogStyleFor(view.species, envelope)
  const gatherReachM = Math.max(36, Math.min(envelope.minStandoffM * 1.45, 52))
  const gatherPlan = !easing
    ? findGatherPlan(
        animals,
        confirmedImmobileSet,
        view.drone,
        fallbackHeading,
        gatherReachM / metresPerUnit,
        metresPerUnit,
        view.origin,
        view.destination,
        view.gate,
        activeExclusions,
        memory.gatherTargetCenter,
        view.delegatedStrayCenter,
        !memory.initialGatherComplete,
        memory.gatherAnchorCenter ?? null,
      )
    : null
  if (gatherPlan) {
    memory.gatherTargetCenter = gatherPlan.strayCenter
    if (!memory.initialGatherComplete)
      memory.gatherAnchorCenter = gatherPlan.mainCenter
  }
  else if (!easing) {
    memory.gatherTargetCenter = null
    if (memory.initialGatherComplete)
      memory.gatherAnchorCenter = null
  }

  // Proactive breakaway detection: reuse early check when not easing or gathering.
  const breakawayPlan = (!easing && !gatherPlan && !view.braceHold) ? earlyBreakaway : null

  // Proactive maternal wait-and-call pacing: if juveniles stretch > 14 m behind
  // their nearest adult while moving, insert a calm 3 s regrouping pause BEFORE
  // the 28 m pair_split alarm can ever trigger.
  if (memory.maternalPauseSeconds > 0)
    memory.maternalPauseSeconds = Math.max(0, memory.maternalPauseSeconds - dt)
  if (memory.maternalCooldownSeconds > 0)
    memory.maternalCooldownSeconds = Math.max(0, memory.maternalCooldownSeconds - dt)
  const juvGapM = maxJuvenileSeparationM(tracks, metresPerUnit)
  if (juvGapM > 14 && view.mobSpeedMs > 0.35 && memory.maternalPauseSeconds <= 0 && memory.maternalCooldownSeconds <= 0 && !easing) {
    memory.maternalPauseSeconds = 3.0
    memory.maternalCooldownSeconds = 18
  }

  // Decay lie-down compliance pause & cooldown timers.
  if (memory.lieDownPauseSeconds > 0)
    memory.lieDownPauseSeconds = Math.max(0, memory.lieDownPauseSeconds - dt)
  if (memory.lieDownCooldownSeconds > 0)
    memory.lieDownCooldownSeconds = Math.max(0, memory.lieDownCooldownSeconds - dt)

  // Zero-lag backoff on collective startle (startleRatio >= 0.20).
  const needsActiveRetreat = (
    closestApproachM < envelope.minStandoffM + 2
    || distress.approachingDroneIndices.length > 0
    || distress.startleRatio >= 0.20
    || agitation > EASE_AT * GIVE_GROUND_AT
    || memory.agitatedTicks > 2
    || memory.altitudeM >= envelope.maxAltitudeM * 0.75
  )

  // Behavioral state transitions.
  if (abort) {
    memory.phase = 'abort'
  }
  else if (arrived) {
    memory.phase = 'arrived'
  }
  else if (humanOrDogNearby || vehicleNearby) {
    memory.phase = 'human_yield'
  }
  else if (missingHeadRatio > 0.2) {
    memory.phase = 'perception_hold'
  }
  else if (needsRoadGuard) {
    memory.phase = 'road_guard'
  }
  else if (easing) {
    memory.acclimateElapsedSeconds = envelope.acclimateSeconds
    memory.phase = needsActiveRetreat ? 'soft_backoff' : 'freeze_yield'
  }
  else if (memory.acclimateElapsedSeconds < envelope.acclimateSeconds) {
    memory.phase = 'acclimate'
    memory.acclimateElapsedSeconds += dt
  }
  else if (
    (memory.phase === 'freeze_yield' || memory.phase === 'soft_backoff' || memory.phase === 'hold_settle')
    && memory.calmStreakSeconds < envelope.settleSeconds
  ) {
    memory.phase = 'hold_settle'
  }
  else if (gatherPlan) {
    memory.phase = 'gather_subgroup'
  }
  else if (breakawayPlan) {
    memory.phase = 'head_breakaway'
  }
  else if (memory.gateBalkSeconds >= 18) {
    memory.phase = 'gate_balk_sweep'
  }
  else if (nearGate) {
    memory.phase = 'gate_pace'
  }
  else if (corridorProgressMs < effectiveMaxWalkMs * STALLED && memory.standoffMultiple > 1.25) {
    memory.phase = 'probe'
  }
  else {
    memory.phase = 'drive'
  }

  // Passing a confirmed stationary/immobile animal left behind? Enforce a wide,
  // quiet sanctuary pass-by so the aircraft never crowds a lame/birthing animal.
  const nearImmobile = [...confirmedImmobileSet].some(
    idx => distance(tracks[idx]!.position, view.drone) * metresPerUnit < envelope.minStandoffM * 2.2,
  )

  // Altitude and standoff control by phase.
  let desiredAltitudeM = memory.altitudeM
  const fullySettled = memory.calmStreakSeconds >= envelope.settleSeconds
    && memory.agitatedTicks === 0
    && (memory.breaches.speed ?? 0) === 0
    && distress.peak < 0.45

  // Reversible altitude relaxation: if the mob has been completely calm AND
  // stalled because a prior ease-off ratcheted the altitude floor above
  // flight-zone reach, quietly step the floor down at a gentle descent rate.
  // When working upwind of the mob, hold an extra wind-acoustic altitude margin
  // so downwind sound refraction stays well below the quiet ceiling without
  // losing flight-zone contact.
  const quietFloorBonusM = (widePaddockGather && envelope.maxReceivedSplDb >= 50) ? 8 : 0
  const quietBaseAltM = Math.min(shearMaxAltM, envelope.minAltitudeM + quietFloorBonusM)
  const rawWindBonusM = windTowardAnimalMs > 1.5
    ? clamp((windTowardAnimalMs - 1.5) * 3.0, 0, 15)
    : 0
  const windAcousticHeadroomDb = envelope.maxReceivedSplDb - currentSplDb
  const windBonusScale = (windAcousticHeadroomDb >= 2.0 && view.mobSpeedMs < effectiveMaxWalkMs * 0.45 && distress.peak < 0.55)
    ? clamp(1 - (windAcousticHeadroomDb - 1.5) * 0.28, 0.2, 1)
    : 1
  const windQuietAltM = rawWindBonusM > 0
    ? Math.min(shearMaxAltM - 0.5, Math.max(quietBaseAltM, envelope.minAltitudeM + rawWindBonusM * windBonusScale))
    : quietBaseAltM
  const minHardwareAltM = Math.max(envelope.minAltitudeM, dustMinAltM, fovMinAltM, obstacleAltFloorM, windQuietAltM)
  const flightyStallBonusM = (memory.stalledCalmSeconds >= 28 && distress.peak < 0.18 && windAcousticHeadroomDb >= 3.5)
    ? 14
    : 34
  const stalledRelaxFloorM = memory.flightyMobDetected
    ? Math.max(minHardwareAltM, envelope.minAltitudeM + flightyStallBonusM)
    : memory.defensiveMobDetected
      ? Math.max(minHardwareAltM, envelope.minAltitudeM + 26)
      : minHardwareAltM
  if (fullySettled && view.mobSpeedMs < 0.25 && corridorProgressMs < 0.12 && currentSplDb < envelope.maxReceivedSplDb - 3) {
    memory.stalledCalmSeconds += dt
    if (memory.stalledCalmSeconds >= 10 && memory.sessionMinAltitudeM > stalledRelaxFloorM) {
      memory.sessionMinAltitudeM = Math.max(
        stalledRelaxFloorM,
        memory.sessionMinAltitudeM - envelope.maxDescentRateMs * 0.75 * dt,
      )
    }
  }
  else {
    memory.stalledCalmSeconds = 0
  }

  // Border Collie outrun vs. lift alignment check when gathering strays.
  // Use hysteresis (`0.12` once aligned vs `0.42` to enter) and allow wide
  // corner-peel shoulders (`inCorner`) so the drone never thrashes between
  // `outrun_cast` and `peel_corner` when peeling stock out of a 90 deg corner.
  const gatherFetchDir = gatherPlan
    ? normalise(sub(gatherPlan.rejoinTarget, gatherPlan.strayCenter))
    : fallbackHeading
  const droneToStrayDir = gatherPlan
    ? normalise(sub(gatherPlan.strayCenter, view.drone))
    : fallbackHeading
  const alignDot = gatherPlan ? dot(droneToStrayDir, gatherFetchDir) : -1
  const alignEnterThreshold = gatherPlan?.inCorner ? 0.22 : 0.42
  const alignHoldThreshold = gatherPlan?.inCorner ? -0.15 : 0.15
  const gatherAligned = gatherPlan
    ? alignDot >= (memory.gatherWasAligned ? alignHoldThreshold : alignEnterThreshold)
    : false
  // Classic ISDS "Lift Pause": when the aircraft first reaches the top of its
  // wide outrun behind a stray pocket, pause silently for 2.5 to 3.5 s so the
  // strays lift their heads calmly and gather before walking up.
  if (memory.phase === 'gather_subgroup' && gatherAligned && !memory.gatherWasAligned)
    memory.liftPauseSeconds = dogStyle.liftPauseSec
  else if (memory.phase !== 'gather_subgroup' || !gatherAligned)
    memory.liftPauseSeconds = 0
  else if (memory.liftPauseSeconds > 0)
    memory.liftPauseSeconds = Math.max(0, memory.liftPauseSeconds - dt)
  memory.gatherWasAligned = gatherAligned

  // Proactive early-acclimation flightiness detection: if a mob already shows
  // flighty alarm (`peak >= 0.49`) from `>= 1.85x` standoff during the opening
  // 20 seconds (even while hovering quietly in `acclimate`), immediately lift
  // the working altitude floor and widen standoff BEFORE starting the drive.
  if (
    !memory.flightyMobDetected
    && !easing
    && !isBreakawayOnlyNotDronePanic
    && tracks.length >= 25
    && tracks.length < 80
    && view.driveMinutes < 0.35
    && distress.peak >= 0.49
    && closestApproachM >= envelope.minStandoffM * 1.85
    && memory.phase !== 'gather_subgroup'
    && memory.phase !== 'gate_pace'
  ) {
    memory.flightyMobDetected = true
    const flightyReliefAltM = Math.min(shearMaxAltM * 0.78, Math.max(envelope.minAltitudeM + 38, 58))
    memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, flightyReliefAltM)
    memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM * 1.32)
    memory.standoffMultiple = Math.max(memory.standoffMultiple, 1.85)
  }

  if (memory.phase === 'abort' || memory.phase === 'perception_hold' || memory.phase === 'human_yield') {
    desiredAltitudeM = Math.min(shearMaxAltM, view.altitudeM + quietClimbCap * dt)
  }
  else if (memory.phase === 'road_guard') {
    desiredAltitudeM = Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minAltitudeM + 20))
  }
  else if (memory.phase === 'freeze_yield' || memory.phase === 'soft_backoff') {
    desiredAltitudeM = Math.min(shearMaxAltM, view.altitudeM + quietClimbCap * dt)
    if (memory.phase === 'soft_backoff') {
      const step = (closestApproachM < envelope.minStandoffM || distress.startleRatio >= 0.20)
        ? BACK_OFF_PER_SEC * 2.2 * dt
        : BACK_OFF_PER_SEC * dt
      memory.standoffMultiple = Math.min(MAX_STANDOFF_MULTIPLE, memory.standoffMultiple + step)
    }
  }
  else if (memory.phase === 'acclimate' || memory.phase === 'hold_settle' || memory.phase === 'arrived') {
    desiredAltitudeM = Math.min(shearMaxAltM, Math.max(memory.sessionMinAltitudeM, view.altitudeM))
  }
  else {
    // Proactive silent lift for a flighty individual (`peak >= 0.49`) in a large
    // open-pasture herd (`>= 80` head) before mob-wide agitation ever occurs:
    // climb smoothly above the flighty visual-intrusion threshold (~82 m slant)
    // and hold that floor so we never dive back into their flight zone mid-drive.
    // Not at the gate: a peak there is the squeeze of the gate mouth on the
    // animals in it, whether pacing them through or sweeping a balk, and
    // lifting away for good would leave the mob standing in the gateway.
    if (
      distress.peak >= 0.49
      && tracks.length >= 80
      && !isBreakawayOnlyNotDronePanic
      && memory.phase !== 'gather_subgroup'
      && memory.phase !== 'gate_pace'
      && memory.phase !== 'gate_balk_sweep'
    ) {
      memory.flightyMobDetected = true
      const flightyReliefAltM = Math.min(shearMaxAltM * 0.78, Math.max(envelope.minAltitudeM + 38, 58))
      memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, flightyReliefAltM)
      memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM * 1.24)
    }

    // Calm gate-funnel altitude relief: never work down at 20 m right on top of
    // a gate mouth once the leaders have crossed into the new paddock; glide up
    // quietly (+10 m at <= 0.24 m/s) so gatepost turns stay unhurried while
    // never climbing away from a mob that is balking before the gate.
    const gateReliefAltM = (
      memory.phase === 'gate_pace'
      && memory.gateBalkSeconds < 2
      && currentSplDb < envelope.maxReceivedSplDb - 6.5
      && view.driveMinutes < envelope.maxDriveMinutes * 0.72
      && (envelope.maxDriveMinutes > 12
        ? ((atGateMouth && corridorProgressMs >= 0.16) || onDestCount > 0 || distress.peak >= 0.34)
        : (envelope.maxReceivedSplDb <= 46 && tracks.length <= 60))
    )
      ? Math.min(shearMaxAltM, Math.max(minHardwareAltM, envelope.minAltitudeM + 10))
      : minHardwareAltM

    if (nearImmobile) {
      // Quiet high glide around a confirmed immobile lame animal to stay well below dB cap.
      desiredAltitudeM = Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minStandoffM + 16))
    }
    else if (wideRearReposition) {
      // After fetching a gate-side pocket back to the main body, cast high
      // outside the reunited mob to reach the rear balance point cleanly
      // without crowding past their heads at low altitude.
      desiredAltitudeM = Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minAltitudeM + 22))
    }
    else if (memory.phase === 'gather_subgroup') {
      // Outrun (casting around outside the stray): fly high so we never spook
      // or split the stray further away. On tight acoustic envelopes (< 50 dB),
      // hold altitude level during the top-of-outrun Lift Pause (zero BVI
      // descent slap!). Once walking up to fetch, hold a calm working floor
      // (+10 to +12 m above minimum on standard envelopes) so cornered or
      // scattered pockets lift calmly without low-altitude visual stress.
      const wideFetchCalmAltBonusM = ((memory.initialSpreadM ?? 0) > 220 && animals.length <= 60 && !memory.flightyMobDetected && distress.peak < 0.28 && !gatherPlan?.inCorner)
        ? 4
        : (widePaddockGather ? 12 : 10)
      const compactStrayFetchAlt = (
        gatherPlan
        && envelope.maxReceivedSplDb >= 50
        && (
          (activeSpreadM <= 220 && view.driveMinutes < 7.0 && distance(gatherPlan.strayCenter, gatherPlan.mainCenter) * metresPerUnit <= 160)
          || gatherPlan.inCorner
          || widePaddockGather
        )
      )
        ? Math.min(shearMaxAltM, Math.max(minHardwareAltM, envelope.minAltitudeM + wideFetchCalmAltBonusM))
        : minHardwareAltM
      const outrunAltBonusM = widePaddockGather ? 22 : 18
      const targetGatherAlt = (memory.liftPauseSeconds > 0 && envelope.maxReceivedSplDb < 50)
        ? view.altitudeM
        : gatherAligned
          ? compactStrayFetchAlt
          : Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minAltitudeM + outrunAltBonusM))
      desiredAltitudeM = Math.min(shearMaxAltM, targetGatherAlt)
    }
    else if (view.altitudeM < Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM)) {
      desiredAltitudeM = Math.min(shearMaxAltM, Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM))
    }
    else if (
      fullySettled
      && view.mobSpeedMs < effectiveMaxWalkMs * 0.30
      && view.altitudeM > Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM)
    ) {
      desiredAltitudeM = Math.max(Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM), view.altitudeM - envelope.maxDescentRateMs * dt)
    }

    // Bud Williams positive-reinforcement & Border Collie "lie down / stand there"
    // micro-pause: when stock walk calmly in the ideal pace band, hold completely
    // still briefly so pressure immediately turns off as a reward.
    const inIdealWalkBand = corridorProgressMs >= effectiveMaxWalkMs * 0.45
      && corridorProgressMs <= effectiveMaxWalkMs * 0.85
      && !easing
    if (inIdealWalkBand) {
      memory.idealWalkSeconds += dt
      if (memory.idealWalkSeconds >= 12) {
        memory.standoffMultiple = Math.min(MAX_STANDOFF_MULTIPLE, memory.standoffMultiple + 0.03)
        if (memory.lieDownCooldownSeconds <= 0 && memory.phase === 'drive') {
          memory.lieDownPauseSeconds = dogStyle.lieDownSec
          memory.lieDownCooldownSeconds = 26
        }
        memory.idealWalkSeconds = 0
      }
    }
    else {
      memory.idealWalkSeconds = Math.max(0, memory.idealWalkSeconds - dt)
    }

    // Predictive "Lead-Eye" speed-derivative pacing: read mob acceleration
    // and ease pressure slightly BEFORE the mob crests above the serene
    // grazing-walk sweet spot (<= 47% of legal speed ceiling).
    const prevSpeed = memory.prevMobSpeedMs ?? view.mobSpeedMs
    const mobAccelMs2 = (view.mobSpeedMs - prevSpeed) / dt
    memory.prevMobSpeedMs = view.mobSpeedMs
    const predictedMobSpeedMs = view.mobSpeedMs + clamp(mobAccelMs2, 0, 0.35) * 2.5

    // Only close standoff when genuinely calm, not compressing accordion-style,
    // not during leader-follow or water-drinking grace, and not crowding a mob
    // that is already walking smoothly or approaching the quiet SPL comfort target.
    const tightClock = envelope.maxDriveMinutes <= 12
    const smoothPaceWindow = memory.initialGatherComplete === true
      && memory.easeOffs === 0
      && distress.approachingDroneIndices.length === 0
      && view.altitudeM <= envelope.minAltitudeM + 24
      && view.driveMinutes < envelope.maxDriveMinutes * (
        widePaddockGather
          ? 0.62
          : (tightClock ? (tracks.length <= 60 ? 0.62 : 0.45) : (tracks.length <= 60 ? 0.68 : 0.43))
      )
    const closeProgressRatio = widePaddockGather
      ? 0.38
      : smoothPaceWindow ? (tightClock ? (tracks.length <= 60 ? 0.36 : 0.39) : 0.34) : 0.38
    const closeSpeedRatio = widePaddockGather
      ? 0.42
      : smoothPaceWindow ? (tightClock ? (tracks.length <= 60 ? 0.42 : 0.46) : 0.40) : 0.52
    const easeSpeedRatio = widePaddockGather
      ? 0.39
      : tightClock ? (tracks.length <= 60 ? 0.41 : 0.47) : 0.37
    const effectivePredSpeedMs = tightClock ? view.mobSpeedMs : predictedMobSpeedMs
    const quietComfortFloorDb = envelope.maxReceivedSplDb - (envelope.maxReceivedSplDb >= 50 ? 7.6 : 5.2)
    const gateDensityPerM2 = view.gate ? gateCrowdDensityPerM2(animals, view.gate, metresPerUnit) : 0
    const gateThroatCrowded = memory.phase === 'gate_pace'
      && (
        distress.peak > 0.46
        || view.mobSpeedMs > effectiveMaxWalkMs * (tightClock ? 0.52 : 0.45)
        || (!tightClock && gateDensityPerM2 > 0.38)
      )
    const safeToClose = !easing
      && !accordionCompressing
      && !drinkingGrace
      && !gateThroatCrowded
      && memory.leaderFollowPauseSeconds <= 0
      && (memory.phase !== 'gate_balk_sweep' || memory.standoffMultiple > 1.45)
      && memory.calmStreakSeconds >= Math.min(envelope.settleSeconds * 0.35, 8)
      && distress.frozenIndices.length === 0
      && distress.crushCount === 0
      && !distress.juvenileSeparated
      && corridorProgressMs < effectiveMaxWalkMs * closeProgressRatio
      && effectivePredSpeedMs < effectiveMaxWalkMs * closeSpeedRatio
      && view.mobSpeedMs < effectiveMaxWalkMs * closeSpeedRatio
      && currentSplDb < envelope.maxReceivedSplDb - 2.0

    if (safeToClose) {
      const farStalledProbe = (tightClock || widePaddockGather) && memory.phase === 'probe' && corridorProgressMs < 0.15 && closestApproachM > (memory.sessionMinStandoffM + windBonusM) * 1.25 && distress.peak < 0.25
      const closeRate = memory.phase === 'gate_pace'
        ? CLOSE_IN_PER_SEC * 0.45
        : farStalledProbe
          ? CLOSE_IN_PER_SEC * 1.65
          : (memory.phase === 'gather_subgroup' && gatherAligned && distress.peak < 0.35 && currentSplDb < envelope.maxReceivedSplDb - 5)
              ? CLOSE_IN_PER_SEC * (widePaddockGather ? 1.85 : 1.45)
              : CLOSE_IN_PER_SEC
      const upwindNeedsContact = windTowardAnimalMs > 2.5
        && corridorProgressMs < effectiveMaxWalkMs * 0.28
        && currentSplDb < envelope.maxReceivedSplDb - 1.5
        && distress.peak < 0.52
        && view.driveMinutes > 0.6
      const minStandoffMult = (envelope.maxReceivedSplDb <= 47 && windTowardAnimalMs > 2.5 && !upwindNeedsContact && view.driveMinutes < envelope.maxDriveMinutes * 0.85)
        ? 1.10
        : (envelope.maxReceivedSplDb <= 46 && view.driveMinutes < envelope.maxDriveMinutes * (tracks.length <= 60 ? 0.60 : 0.44) && memory.phase !== 'gather_subgroup')
            ? (tracks.length <= 60 ? 1.28 : 1.17)
            : 1.0
      memory.standoffMultiple = Math.max(minStandoffMult, memory.standoffMultiple - closeRate * dt)
    }
    else {
      // Predictive lead-eye smooth-walk governor + universal anti-surge guard:
      //  - Inside `smoothPaceWindow`, gently release pressure BEFORE predicted
      //    mob speed crests past the calm walking band.
      //  - Outside `smoothPaceWindow`, proactively release pressure above
      //    `0.60 * maxWalk` so reunited mobs never surge into `TOO_FAST`.
      const speedRatio = view.mobSpeedMs / Math.max(effectiveMaxWalkMs, 1e-6)
      const predRatio = effectivePredSpeedMs / Math.max(effectiveMaxWalkMs, 1e-6)
      const universalAntiSurge = memory.initialGatherComplete === true && !smoothPaceWindow && speedRatio > 0.48
      const smoothPaceEase = smoothPaceWindow && (predRatio > easeSpeedRatio + 0.02 || speedRatio > easeSpeedRatio)
      if (
        accordionCompressing
        || universalAntiSurge
        || smoothPaceEase
        || (gateThroatCrowded && (view.mobSpeedMs > effectiveMaxWalkMs * 0.36 || distress.peak > 0.48))
        || (memory.phase === 'gate_pace' && corridorProgressMs > effectiveMaxWalkMs * (smoothPaceWindow ? (tightClock ? 0.48 : 0.37) : 0.45))
        || (currentSplDb > quietComfortFloorDb + 0.8 && corridorProgressMs >= effectiveMaxWalkMs * 0.32 && !tightClock)
      ) {
        const excessGain = universalAntiSurge
          ? clamp((speedRatio - 0.60) * 10.0, 0.55, 1.05)
          : smoothPaceEase
            ? clamp((Math.max(speedRatio, predRatio) - easeSpeedRatio) * 7.5, 0.54, 0.96)
            : 0.46
        // Anti-windup for smooth low-altitude pace easing: when altitude +
        // elevation-angle geometry already holds a wider slant than
        // `standoffMultiple`, start easing from the actual held slant instead
        // of wasting seconds unwinding deadband.
        const useAntiWindup = smoothPaceEase && !tightClock && view.altitudeM <= envelope.minAltitudeM + 14 && tracks.length <= 80
        const minGeomMult = useAntiWindup
          ? (view.altitudeM / dmath.sin(MAX_ELEVATION_RAD)) / Math.max(memory.sessionMinStandoffM + windBonusM, 1)
          : 0
        const baseMult = Math.max(memory.standoffMultiple, Math.min(MAX_STANDOFF_MULTIPLE, minGeomMult))
        // A calm mob at the gate is funnelled along the fence into the opening
        // and quickens for that whatever the aircraft does. Once the aircraft
        // is past the flight zone it has measured, it presses on nobody, so
        // backing further off cannot slow the mob and only loses contact.
        const gateRetreatCapMult = memory.phase === 'gate_pace' && distress.peak < 0.45 && (memory.observedFlightZoneM ?? 0) > 0
          ? (memory.observedFlightZoneM! * 1.15) / Math.max(memory.sessionMinStandoffM + windBonusM, 1)
          : MAX_STANDOFF_MULTIPLE
        memory.standoffMultiple = Math.max(
          memory.standoffMultiple,
          Math.min(MAX_STANDOFF_MULTIPLE, gateRetreatCapMult, baseMult + BACK_OFF_PER_SEC * excessGain * dt),
        )
      }
    }
  }

  // Smooth vertical velocity with acceleration limiting and BVI anti-slap
  // descent cap: when airspeed is low (< 0.85 m/s), descending faster than
  // ~0.18 m/s drops the aircraft through its own turbulent rotor wash, causing
  // sharp Blade-Vortex Interaction (BVI) acoustic slap.
  const currentAirspeedMs = length(effectiveWindMs ? sub(memory.velocityMs, effectiveWindMs) : memory.velocityMs)
  const bviDescentCapMs = (envelope.maxReceivedSplDb < 50 && currentAirspeedMs < 0.85)
    ? Math.min(envelope.maxDescentRateMs, 0.10 + 0.14 * (currentAirspeedMs / 0.85))
    : envelope.maxDescentRateMs
  const rawVz = clamp(
    (desiredAltitudeM - view.altitudeM) / dt,
    -bviDescentCapMs,
    quietClimbCap,
  )
  const maxDvz = envelope.maxAccelMs2 * 0.65 * dt
  memory.verticalVelMs = clamp(rawVz, memory.verticalVelMs - maxDvz, memory.verticalVelMs + maxDvz)
  const smoothMaxAlt = Math.max(shearMaxAltM, view.altitudeM - envelope.maxDescentRateMs * dt)
  const nextAltitudeM = clamp(view.altitudeM + memory.verticalVelMs * dt, envelope.minAltitudeM, smoothMaxAlt)
  memory.altitudeM = nextAltitudeM

  // Steering heading: hazard-flank guard + fence-pinning avoidance.
  let heading = steerAround(activeAnimals, activeMiddle, fallbackHeading, activeExclusions, metresPerUnit)
  heading = avoidFencePinning(activeMiddle, heading, view.origin, view.gate, view.gateWidthM ?? 14, metresPerUnit)

  // Standoff geometry (slant + max elevation angle cap).
  // When working upwind with ample acoustic headroom (>= 2 dB below ceiling)
  // and a slow/stalled calm mob, trim excess upwind standoff bonus so flight-zone
  // contact is preserved without approaching the acoustic ceiling.
  const effectiveWindBonusM = (windBonusM > 0 && windAcousticHeadroomDb >= 2.0 && view.mobSpeedMs < effectiveMaxWalkMs * 0.42 && distress.peak < 0.55)
    ? windBonusM * clamp(1 - (windAcousticHeadroomDb - 1.5) * 0.24, 0.30, 1)
    : windBonusM
  const effectiveBaseStandoffM = memory.sessionMinStandoffM + effectiveWindBonusM
  const targetSlantM = effectiveBaseStandoffM * memory.standoffMultiple
  const minGroundForElevation = nextAltitudeM / dmath.tan(MAX_ELEVATION_RAD)
  const groundM = Math.max(
    targetSlantM * MIN_GROUND_FRACTION,
    minGroundForElevation,
    Math.sqrt(Math.max(targetSlantM * targetSlantM - nextAltitudeM * nextAltitudeM, 0)),
  )
  const trueSlantStandoffM = dmath.hypot(groundM, nextAltitudeM)
  const standoffUnits = groundM / metresPerUnit

  // Compute nominal horizontal target and recognizable sheepdog maneuver.
  let desiredPos = view.drone
  let maneuver: DogManeuver = 'balance_drive'

  if (memory.phase === 'abort') {
    maneuver = 'abort'
    const awayDir = normalise(sub(view.drone, middle))
    const dir = awayDir.x === 0 && awayDir.y === 0 ? vec(0, -1) : awayDir
    desiredPos = clampToField(add(middle, scale(dir, Math.max(trueSlantStandoffM * 1.4, envelope.minStandoffM * 3.0) / metresPerUnit)))
  }
  else if (
    memory.phase === 'acclimate'
    || memory.phase === 'perception_hold'
    || memory.phase === 'hold_settle'
    || memory.phase === 'human_yield'
    || memory.phase === 'freeze_yield'
    || drinkingGrace
    || memory.leaderFollowPauseSeconds > 0
    || memory.maternalPauseSeconds > 0
    || memory.lieDownPauseSeconds > 0
    || view.braceHold
  ) {
    desiredPos = view.drone
    maneuver = memory.phase === 'acclimate'
      ? 'acclimate_hold'
      : memory.phase === 'human_yield'
        ? 'human_yield'
        : memory.phase === 'perception_hold'
          ? 'perception_hold'
          : memory.phase === 'freeze_yield'
            ? 'yield_climb'
            : memory.phase === 'hold_settle'
              ? 'settle_hold'
              : memory.maternalPauseSeconds > 0
                ? 'maternal_pace'
                : view.braceHold
                  ? 'brace_hold'
                  : 'lie_down_reward'
  }
  else if (memory.phase === 'arrived') {
    maneuver = 'arrived'
    const awayDir = normalise(sub(view.drone, middle))
    const dir = awayDir.x === 0 && awayDir.y === 0 ? scale(heading, -1) : awayDir
    desiredPos = clampToField(add(middle, scale(dir, Math.max(distance(view.drone, middle) * metresPerUnit, groundM * 1.15) / metresPerUnit)))
  }
  else if (memory.phase === 'road_guard' && hazardRisk.animalPos && hazardRisk.hazardRing) {
    maneuver = 'road_intercept'
    const awayFromHazard = outwardNormalFromRing(hazardRisk.animalPos, hazardRisk.hazardRing)
    const roadClearanceM = distanceToNearestRing(hazardRisk.animalPos, [hazardRisk.hazardRing]) * metresPerUnit
    if (roadClearanceM < envelope.minStandoffM + 12) {
      const tangentA = rotate(awayFromHazard, Math.PI / 2)
      const tangentB = rotate(awayFromHazard, -Math.PI / 2)
      const shoulderDir = dot(tangentA, heading) >= dot(tangentB, heading) ? tangentA : tangentB
      const safeDir = normalise(add(scale(shoulderDir, 0.78), scale(awayFromHazard, 0.62)))
      desiredPos = clampToField(add(hazardRisk.animalPos, scale(safeDir, groundM / metresPerUnit)))
    }
    else {
      const towardHazard = scale(awayFromHazard, -1)
      desiredPos = clampToField(add(hazardRisk.animalPos, scale(towardHazard, (groundM * 0.9) / metresPerUnit)))
    }
    desiredPos = orbitOutsideMob(view.drone, desiredPos, middle, animals, groundM, metresPerUnit)
  }
  else if (memory.phase === 'soft_backoff') {
    maneuver = 'yield_climb'
    const defensiveOnly = distress.approachingDroneIndices.length > 0 && !isMobDistressEase
    const focusIdx = distress.approachingDroneIndices[0] ?? (distress.worstIndex >= 0 ? distress.worstIndex : nearestIndex)
    const focusPos = focusIdx >= 0 && focusIdx < animals.length ? animals[focusIdx]! : activeMiddle
    const awayFromMob = normalise(sub(view.drone, activeMiddle))
    const rawAway = normalise(sub(view.drone, focusPos))
    // Never back off forward into the body of the mob: if retreating from one
    // individual would aim toward `activeMiddle`, retreat strictly away from the mob.
    const chosenAway = (awayFromMob.x !== 0 || awayFromMob.y !== 0) && dot(rawAway, awayFromMob) < 0.25
      ? awayFromMob
      : rawAway
    const baseDir = chosenAway.x === 0 && chosenAway.y === 0 ? scale(heading, -1) : chosenAway
    const dir = defensiveOnly
      ? normalise(add(scale(baseDir, 0.55), scale(rotate(baseDir, Math.PI / 2), 0.85)))
      : baseDir
    const currentGapM = distance(view.drone, focusPos) * metresPerUnit
    const retreatDistM = Math.max(groundM + 10, currentGapM + 14)
    desiredPos = clampToField(add(focusPos, scale(dir, retreatDistM / metresPerUnit)))
  }
  else if (memory.phase === 'head_breakaway' && breakawayPlan) {
    // Proactive Border Collie breakaway intercept: step smoothly ahead and
    // outside of the breaking animal's shoulder to turn its head back into
    // company BEFORE it ever separates 34 m from the flock.
    maneuver = 'head_breakaway'
    const interceptDir = normalise(add(scale(breakawayPlan.escapeDir, 0.72), scale(breakawayPlan.returnDir, -0.68)))
    const safeDir = interceptDir.x === 0 && interceptDir.y === 0 ? breakawayPlan.escapeDir : interceptDir
    const interceptGroundM = Math.max(groundM * 0.95, effectiveBaseStandoffM * 1.15)
    desiredPos = clampToField(add(breakawayPlan.predictedPos, scale(safeDir, interceptGroundM / metresPerUnit)))
    desiredPos = orbitOutsideMob(view.drone, desiredPos, activeMiddle, activeAnimals, groundM * 0.85, metresPerUnit)
  }
  else if (memory.phase === 'gather_subgroup' && gatherPlan) {
    // True Border Collie Outrun -> Lift Pause -> Peel/Fetch:
    const dir = gatherFetchDir.x === 0 && gatherFetchDir.y === 0 ? heading : gatherFetchDir
    const strayRadiusM = gatherPlan.strayPoints.reduce(
      (r, p) => Math.max(r, distance(p, gatherPlan.strayCenter) * metresPerUnit),
      0,
    )
    // Project along the fetch direction so wide lateral pockets do not push
    // the lift station 30 m too far behind the actual rear animal; individual
    // animal standoff is still strictly protected by `enforceStandoffBarrier`.
    const strayRearLagM = gatherPlan.strayPoints.reduce(
      (r, p) => Math.max(r, dot(sub(gatherPlan.strayCenter, p), dir) * metresPerUnit),
      0,
    )
    const effectiveStrayDepthM = widePaddockGather ? strayRearLagM : strayRadiusM
    const compactStrayLift = activeSpreadM <= 220
      && view.driveMinutes < 7.0
      && distance(gatherPlan.strayCenter, gatherPlan.mainCenter) * metresPerUnit <= 160
      && envelope.maxReceivedSplDb >= 50
    const liftGroundM = Math.max(
      Math.min(groundM * 0.90, effectiveBaseStandoffM * (compactStrayLift ? 1.42 : 1.25)),
      effectiveStrayDepthM + effectiveBaseStandoffM * (gatherPlan.inCorner ? 1.12 : compactStrayLift ? 1.20 : 1.05),
    )
    let liftPos = clampToField(sub(gatherPlan.strayCenter, scale(dir, liftGroundM / metresPerUnit)))

    // Fence-corner peel & draw: if tucked into a 90 deg paddock corner or
    // clamped tight against a boundary, step wider onto the open-side shoulder
    // so animals draw cleanly out along the wire rather than pinning into it.
    if (gatherPlan.inCorner || distance(liftPos, gatherPlan.strayCenter) * metresPerUnit < effectiveBaseStandoffM * 1.15) {
      const peelAngles = gatherPlan.inCorner ? [-0.62, 0.62, -1.05, 1.05] : [-0.62, 0.62]
      const scoreCorner = (pt: Vec, angleAbs: number): number => {
        const sep = distance(pt, gatherPlan.strayCenter) * metresPerUnit
        const inOriginBonus = view.origin && pointInRing(pt, view.origin) ? 28 : 0
        const borderPen = (pt.x <= 0.03 || pt.x >= 0.97 || pt.y <= 0.03 || pt.y >= 0.97) ? -35 : 0
        return Math.min(sep, liftGroundM * 1.05) + inOriginBonus + borderPen - angleAbs * 6
      }
      let bestLift = liftPos
      let bestScore = -1e9
      for (const ang of peelAngles) {
        const cand = clampToField(sub(gatherPlan.strayCenter, scale(rotate(dir, ang), liftGroundM / metresPerUnit)))
        const sc = scoreCorner(cand, Math.abs(ang))
        if (sc > bestScore) {
          bestScore = sc
          bestLift = cand
        }
      }
      liftPos = bestLift
    }

    if (!gatherAligned) {
      maneuver = 'outrun_cast'
      const outrunRadiusM = Math.max(strayRadiusM + 68 + dogStyle.outrunMarginBonusM, effectiveBaseStandoffM * 2.15)
      const fromStray = normalise(sub(view.drone, gatherPlan.strayCenter))
      const baseFrom = fromStray.x === 0 && fromStray.y === 0 ? scale(dir, -1) : fromStray
      const leftTan = vec(-baseFrom.y, baseFrom.x)
      const rightTan = vec(baseFrom.y, -baseFrom.x)
      const toLift = normalise(sub(liftPos, view.drone))

      const leftCand = clampToField(add(gatherPlan.strayCenter, scale(normalise(add(baseFrom, scale(leftTan, 0.95))), outrunRadiusM / metresPerUnit)))
      const rightCand = clampToField(add(gatherPlan.strayCenter, scale(normalise(add(baseFrom, scale(rightTan, 0.95))), outrunRadiusM / metresPerUnit)))
      const directOrbitCand = orbitOutsideMob(
        view.drone,
        liftPos,
        gatherPlan.strayCenter,
        gatherPlan.strayPoints,
        Math.max(effectiveBaseStandoffM * 1.15, strayRadiusM + 26),
        metresPerUnit,
      )
      const scoreOutrun = (cand: Vec): number => {
        const stepM = distance(cand, view.drone) * metresPerUnit
        const liftDistNow = distance(view.drone, liftPos) * metresPerUnit
        // Penalize candidates pinned/clamped against a field border or inside a
        // road hazard so the aircraft never deadlocks during an outrun cast.
        const stuckPenalty = (stepM < 15 && liftDistNow > 25) ? -140 : 0
        const borderPenalty = (cand.x <= 0.025 || cand.x >= 0.975 || cand.y <= 0.025 || cand.y >= 0.975) ? -75 : 0
        const inHazardPenalty = activeExclusions.some(r => pointInRing(cand, r)) ? -220 : 0
        const alignLift = dot(normalise(sub(cand, view.drone)), toLift)
        const mainSep = distance(cand, gatherPlan.mainCenter) * metresPerUnit
        const hazSep = activeExclusions.length > 0 ? distanceToNearestRing(cand, activeExclusions) * metresPerUnit : 100
        return stuckPenalty + borderPenalty + inHazardPenalty + alignLift * 50 + Math.min(mainSep, 120) * 0.4 + Math.min(hazSep, 60) * 0.8
      }
      const liftDistNowM = distance(view.drone, liftPos) * metresPerUnit
      const leftScore = scoreOutrun(leftCand) + (memory.outrunSide === -1 ? 28 : 0)
      const rightScore = scoreOutrun(rightCand) + (memory.outrunSide === 1 ? 28 : 0)
      const directScore = scoreOutrun(directOrbitCand)
      if (widePaddockGather && liftDistNowM > 85) {
        const wideDirect = orbitOutsideMob(
          view.drone,
          directOrbitCand,
          gatherPlan.mainCenter,
          gatherPlan.mainBody,
          Math.max(effectiveBaseStandoffM * 2.2, 56),
          metresPerUnit,
        )
        const wideProgressM = distance(wideDirect, view.drone) * metresPerUnit
        if (!activeExclusions.some(r => pointInRing(wideDirect, r)) && wideProgressM >= 14) {
          desiredPos = wideDirect
        }
        else if (rightScore > leftScore && rightScore >= directScore) {
          memory.outrunSide = 1
          desiredPos = rightCand
        }
        else if (leftScore >= directScore) {
          memory.outrunSide = -1
          desiredPos = leftCand
        }
        else {
          desiredPos = directOrbitCand
        }
      }
      else if (rightScore > leftScore && rightScore >= directScore) {
        memory.outrunSide = 1
        desiredPos = rightCand
      }
      else if (leftScore >= directScore) {
        memory.outrunSide = -1
        desiredPos = leftCand
      }
      else {
        desiredPos = directOrbitCand
      }
    }
    else if (memory.liftPauseSeconds > 0) {
      memory.outrunSide = undefined
      // Top-of-outrun ISDS Lift Pause: hold silently on balance point before walking up.
      maneuver = 'lift_pause'
      desiredPos = view.drone
    }
    else {
      maneuver = gatherPlan.inCorner ? 'peel_corner' : 'fetch_strays'
      desiredPos = liftPos
      desiredPos = orbitOutsideMob(view.drone, desiredPos, gatherPlan.mainCenter, gatherPlan.mainBody, groundM * 0.85, metresPerUnit)
    }
  }
  else {
    // Active calm driving (`probe`, `drive`, `gate_pace`, `gate_balk_sweep`).
    const finishingTail = view.destination != null && onDestination >= 0.70 && onDestination < ARRIVED_FULL_SHARE
    const effectiveRearWeight = finishingTail ? 0.78 : REAR_WEIGHT
    const lagCap = (effectiveBaseStandoffM * (finishingTail ? 3.2 : MAX_ANCHOR_LAG)) / metresPerUnit
    const rearPos = rearmostActive(animals, activeMiddle, heading, confirmedImmobileSet)
    const rearOffset = sub(rearPos, activeMiddle)
    const lag = length(rearOffset)
    const anchor = add(
      activeMiddle,
      scale(lag > lagCap ? scale(normalise(rearOffset), lagCap) : rearOffset, effectiveRearWeight),
    )

    // Adaptive width-matched Border Collie wearing + dynamic lead-heading balance
    // + gate-post leak guarding + rear blind-spot avoidance.
    // Once stock are actively flowing through a gate (`gate_pace` with animals
    // already on destination), hold steadier behind the funnel (`0.55x` weave)
    // so wing animals at the gate posts do not zig-zag laterally.
    const widthSpanRad = mobRearAngularSpanRad(animals, activeMiddle, heading, groundM, confirmedImmobileSet, metresPerUnit)
    const rawSweepAmp = memory.phase === 'gate_balk_sweep'
      ? GATE_BALK_SWEEP_RAD
      : clamp(widthSpanRad * 0.78, 0.16, 0.44)
    const sweepAmp = (memory.phase === 'gate_pace' && onDestCount > 0 && view.driveMinutes < envelope.maxDriveMinutes * 0.75)
      ? rawSweepAmp * 0.55
      : rawSweepAmp
    const sweepRate = (memory.phase === 'gate_balk_sweep' ? PENDULUM_RAD_PER_SEC * 1.28 : PENDULUM_RAD_PER_SEC) * dogStyle.weaveRateScale
    memory.pendulumPhase += sweepRate * dt

    const wearBias = memory.phase === 'gate_balk_sweep'
      ? 0
      : flankWearingBiasRad(animals, activeMiddle, heading, confirmedImmobileSet, metresPerUnit)
    const leadBalanceBias = memory.phase === 'gate_balk_sweep'
      ? 0
      : leadHeadingBalanceBiasRad(tracks, activeMiddle, heading, confirmedImmobileSet, metresPerUnit, dt)
    const gatePostLeak = memory.phase === 'gate_pace'
      ? detectGatePostLeak(animals, view.gate, view.gateWidthM ?? 20, heading, view.origin, confirmedImmobileSet, metresPerUnit)
      : 0

    let quarterAngle = clamp(dmath.sin(memory.pendulumPhase) * sweepAmp + wearBias + leadBalanceBias, -0.54, 0.54)

    if (gatePostLeak !== 0) {
      // Step onto the leaking gate-post shoulder to funnel wings cleanly into the mouth.
      quarterAngle = clamp(-gatePostLeak * 0.38 + wearBias * 0.32, -0.54, 0.54)
      maneuver = 'gate_post_guard'
    }
    else if (Math.abs(frontLateralDriftM) > 18 && memory.phase !== 'gate_balk_sweep') {
      const bendBias = clamp((Math.abs(frontLateralDriftM) - 18) / 35, 0, 1) * 0.32
      quarterAngle = clamp((frontLateralDriftM > 0 ? bendBias : -bendBias) + wearBias * 0.5 + leadBalanceBias * 0.5, -0.54, 0.54)
      maneuver = 'flank_wear'
    }
    else if (view.sunAzimuthRad != null && view.sunElevationRad != null && memory.phase !== 'gate_balk_sweep' && Math.abs(wearBias) < 0.08) {
      const leftPos = sub(anchor, scale(rotate(heading, -REAR_QUARTER_ANGLE_RAD), standoffUnits))
      const rightPos = sub(anchor, scale(rotate(heading, REAR_QUARTER_ANGLE_RAD), standoffUnits))
      const leftShadow = groundShadowPosition(leftPos, nextAltitudeM, view.sunAzimuthRad, view.sunElevationRad, metresPerUnit)
      const rightShadow = groundShadowPosition(rightPos, nextAltitudeM, view.sunAzimuthRad, view.sunElevationRad, metresPerUnit)
      quarterAngle = distance(leftShadow, activeMiddle) >= distance(rightShadow, activeMiddle)
        ? -REAR_QUARTER_ANGLE_RAD
        : REAR_QUARTER_ANGLE_RAD
      maneuver = 'balance_drive'
    }
    else {
      maneuver = memory.phase === 'gate_balk_sweep'
        ? 'balk_sweep'
        : memory.phase === 'gate_pace'
          ? 'gate_funnel'
          : (Math.abs(wearBias) > 0.12 || Math.abs(leadBalanceBias) > 0.12)
              ? 'flank_wear'
              : 'balance_drive'
    }

    // Rear blind-spot avoidance & steady cross-wind acoustic flank: hold the
    // quieter cross-wind flank (offset against the cross-track wind component)
    // without oscillating back across dead-upwind 0 deg, cutting wind-carried
    // rotor noise while walking the mob smoothly into the gate.
    const minQuarterRad = (windTowardAnimalMs > 2.5 && envelope.maxReceivedSplDb < 50 && memory.phase !== 'gate_balk_sweep')
      ? 0.66
      : 0.14
    if (Math.abs(quarterAngle) < minQuarterRad)
      quarterAngle = quarterAngle >= 0 ? minQuarterRad : -minQuarterRad

    const workDir = rotate(heading, quarterAngle)
    const primaryCandidate = clampToField(sub(anchor, scale(workDir, standoffUnits)))

    // When near exclusions or 3D obstacles, score 3 predictive arcs (`primary`,
    // `left`, `right`) to pick the smoothest, clearest stockdog flank line.
    if (activeExclusions.length > 0 || airspaceObstacles.length > 0) {
      const leftAlt = clampToField(sub(anchor, scale(rotate(heading, clamp(quarterAngle + 0.24, -0.62, 0.62)), standoffUnits)))
      const rightAlt = clampToField(sub(anchor, scale(rotate(heading, clamp(quarterAngle - 0.24, -0.62, 0.62)), standoffUnits)))
      desiredPos = chooseBestFlankArc(
        [primaryCandidate, leftAlt, rightAlt],
        view.drone,
        activeMiddle,
        heading,
        activeExclusions,
        airspaceObstacles,
        nextAltitudeM,
        metresPerUnit,
      )
    }
    else {
      desiredPos = primaryCandidate
    }

    if (distance(desiredPos, activeMiddle) * metresPerUnit < groundM * 0.9) {
      const left = clampToField(sub(anchor, scale(rotate(heading, -Math.PI / 2), standoffUnits)))
      const right = clampToField(sub(anchor, scale(rotate(heading, Math.PI / 2), standoffUnits)))
      const best = distance(left, activeMiddle) >= distance(right, activeMiddle) ? left : right
      if (distance(best, activeMiddle) > distance(desiredPos, activeMiddle))
        desiredPos = best
    }

    desiredPos = orbitOutsideMob(
      view.drone,
      desiredPos,
      activeMiddle,
      activeAnimals,
      wideRearReposition
        ? Math.max(effectiveBaseStandoffM * 2.25, 58)
        : Math.max(effectiveBaseStandoffM * 0.72, groundM * 0.8),
      metresPerUnit,
    )
  }
  memory.maneuver = maneuver

  // Enforce hard per-animal standoff CBF (inflated by uncertainty sigma),
  // wind-compensated iso-SPL quiet acoustic comfort contour on tight-dB
  // envelopes (<= 47 dB), ground exclusions, and 3D vertical airspace obstacles.
  let quietBarrierStandoffM = effectiveBaseStandoffM
  if (envelope.maxReceivedSplDb <= 45 && !easing) {
    quietBarrierStandoffM = Math.max(quietBarrierStandoffM, 66.6)
  }
  desiredPos = enforceStandoffBarrier(
    desiredPos,
    view.drone,
    nextAltitudeM,
    tracks,
    distress,
    memory.persistentStress,
    quietBarrierStandoffM,
    uncertaintySigmaM,
    activeExclusions,
    airspaceObstacles,
    metresPerUnit,
    confirmedImmobileSet,
  )

  // Velocity, quiet pass-by, airspeed, and acceleration limiting.
  const toTargetM = scale(sub(desiredPos, view.drone), metresPerUnit)
  const distToTargetM = length(toTargetM)
  const desiredDir = normalise(toTargetM)

  const towardMobDir = normalise(sub(middle, view.drone))
  const closingComponent = dot(desiredDir, towardMobDir)

  let speedCapMs = envelope.maxRepositionSpeedMs
  const farPaddockOutrun = !memory.initialGatherComplete
    && gatherPlan != null
    && (distance(gatherPlan.strayCenter, gatherPlan.mainCenter) * metresPerUnit > 140 || widePaddockGather)
  if (memory.phase === 'soft_backoff' || memory.phase === 'abort' || closingComponent < -0.25) {
    speedCapMs = (maneuver === 'outrun_cast' && envelope.maxReceivedSplDb <= 46)
      ? Math.min(envelope.maxRetreatSpeedMs, 1.75)
      : envelope.maxRetreatSpeedMs
  }
  else if (
    (maneuver === 'outrun_cast' || wideRearReposition)
    && closestApproachM >= (farPaddockOutrun || wideRearReposition ? 41 : !memory.initialGatherComplete ? 54 : 68)
    && currentSplDb <= envelope.maxReceivedSplDb - (farPaddockOutrun || wideRearReposition ? 8.2 : 3.5)
    && !(envelope.maxReceivedSplDb < 50 && closestApproachM < 90)
  ) {
    // Wide Border Collie outrun cast well outside every animal's flight zone
    // and well under the acoustic ceiling: glide briskly around the paddock
    // perimeter, then slow to a quiet crawl before lifting the pocket.
    speedCapMs = envelope.maxRetreatSpeedMs
  }
  else if (closingComponent > 0.25 && !((maneuver === 'outrun_cast' && farPaddockOutrun) || wideRearReposition)) {
    const marginM = Math.max(0, closestApproachM - targetSlantM)
    const creepScale = clamp(0.45 + marginM / 45, 0.45, 1.0)
    speedCapMs = envelope.maxApproachSpeedMs * creepScale * weatherPerception.approachSpeedScale
  }

  // Quiet pass-by speed cap when gliding past a stationary lame animal.
  if (nearImmobile && memory.phase !== 'soft_backoff' && memory.phase !== 'abort')
    speedCapMs = Math.min(speedCapMs, 1.2)

  // Coupled 3D thrust-noise budget: decouple brisk vertical climb from
  // high-speed horizontal thrust so rotors never combine vertical and
  // horizontal power at the same instant (eliminating +3 to +4 dB spikes),
  // except when breaking clear of an imminent standoff breach or defensive cow.
  const climbCouplingMinVz = envelope.maxReceivedSplDb < 50 ? 0.18 : 0.42
  if (
    memory.verticalVelMs > climbCouplingMinVz
    && !defensiveApproach
    && !farPaddockOutrun
    && closestApproachM > envelope.minStandoffM + 6
  ) {
    const climbFraction = clamp((memory.verticalVelMs - climbCouplingMinVz) / 0.65, 0, 1)
    const minHorizDuringClimb = envelope.maxReceivedSplDb < 50 ? 0.90 : 1.0
    speedCapMs = Math.min(speedCapMs, Math.max(minHorizDuringClimb, envelope.maxRepositionSpeedMs * (1 - 0.55 * climbFraction)))
  }

  const stoppingSpeedMs = Math.sqrt(2 * envelope.maxAccelMs2 * distToTargetM)
  let desiredSpeedMs = Math.min(speedCapMs, stoppingSpeedMs, distToTargetM / dt)

  let desiredVelMs = scale(desiredDir, desiredSpeedMs)
  if (effectiveWindMs) {
    const airVel = sub(desiredVelMs, effectiveWindMs)
    const maxQuietAirspeedMs = speedCapMs + Math.min(length(effectiveWindMs) * 0.55, 2.5)
    if (length(airVel) > maxQuietAirspeedMs) {
      const headwindFactor = clamp(maxQuietAirspeedMs / length(airVel), 0.35, 1.0)
      desiredSpeedMs *= headwindFactor
      desiredVelMs = scale(desiredDir, desiredSpeedMs)
    }
  }

  // Anti-raptor trajectory curvature smoothing: during calm driving, cap the
  // horizontal velocity heading turn rate so lateral sweeps glide smoothly
  // along wide arcs rather than darting sideways like a hunting hawk.
  const prevSpeedMs = length(memory.velocityMs)
  if (
    prevSpeedMs > 0.35
    && desiredSpeedMs > 0.35
    && (memory.phase === 'drive' || memory.phase === 'probe' || memory.phase === 'gate_pace' || memory.phase === 'gate_balk_sweep')
  ) {
    const prevDir = normalise(memory.velocityMs)
    const desDir = normalise(desiredVelMs)
    const angle = dmath.acos(clamp(dot(prevDir, desDir), -1, 1))
    const maxTurn = 1.15 * dt
    if (angle > maxTurn) {
      const sign = cross(prevDir, desDir) >= 0 ? 1 : -1
      desiredVelMs = scale(rotate(prevDir, sign * maxTurn), desiredSpeedMs)
    }
  }

  const dv = sub(desiredVelMs, memory.velocityMs)
  // Quiet acoustic acceleration soft-cap during calm probe/drive (and tight-dB
  // gathers) when approaching the acoustic comfort band, avoiding pitch chirps.
  const quietAccelScale = (
    safeDefensiveMargin && memory.phase === 'soft_backoff'
  )
    ? 0.36
    : (envelope.maxReceivedSplDb <= 45 && (maneuver === 'lie_down_reward' || closestApproachM < 72) && memory.phase !== 'soft_backoff')
        ? 0.24
        : (envelope.maxReceivedSplDb <= 47 && windTowardAnimalMs > 1.5 && memory.phase !== 'soft_backoff')
            ? 0.20
            : (envelope.maxReceivedSplDb <= 46 && tracks.length <= 60 && (maneuver === 'lie_down_reward' || currentSplDb > envelope.maxReceivedSplDb - 9.0) && memory.phase !== 'soft_backoff')
                ? 0.42
        : (
            (memory.phase === 'probe' || (memory.phase === 'drive' && envelope.maxDriveMinutes > 12) || (memory.phase === 'gather_subgroup' && envelope.maxReceivedSplDb < 50))
            && view.driveMinutes < envelope.maxDriveMinutes * 0.52
            && view.altitudeM <= envelope.minAltitudeM + 20
            && currentSplDb > envelope.maxReceivedSplDb - 10.5
          )
            ? 0.68
            : 1.0
  const maxDv = envelope.maxAccelMs2 * quietAccelScale * dt
  const dvLen = length(dv)
  const nextVelMs = dvLen <= maxDv
    ? desiredVelMs
    : add(memory.velocityMs, scale(normalise(dv), maxDv))

  const accelMs2 = length(sub(nextVelMs, memory.velocityMs)) / dt
  const jerkMs3 = Math.abs(accelMs2 - memory.prevAccelMs2) / dt
  memory.prevAccelMs2 = accelMs2
  memory.velocityMs = nextVelMs

  let moveTo = clampToField(add(view.drone, scale(nextVelMs, dt / metresPerUnit)))

  // Final immediate barrier guard in case an animal closed into standoff, or
  // curvature/inertia carried `moveTo` near a ground exclusion or 3D obstacle.
  const nextSlant = slantRangeM(tracks, moveTo, nextAltitudeM, metresPerUnit).slantM
  const hitsAirspaceObstacle = airspaceObstacles.some(obs =>
    nextAltitudeM < obs.maxHeightM + 10
    && distanceToNearestRing(moveTo, [obs.ring]) * metresPerUnit < (obs.clearanceM ?? 14),
  )
  const hitsExclusion = activeExclusions.some(ring =>
    distanceToNearestRing(moveTo, [ring]) * metresPerUnit < 8,
  )
  if (nextSlant < envelope.minStandoffM + 1.5 || hitsAirspaceObstacle || hitsExclusion) {
    const safePos = enforceStandoffBarrier(
      moveTo,
      view.drone,
      nextAltitudeM,
      tracks,
      distress,
      memory.persistentStress,
      effectiveBaseStandoffM,
      uncertaintySigmaM,
      activeExclusions,
      airspaceObstacles,
      metresPerUnit,
    )
    const escapeVec = sub(safePos, view.drone)
    const maxEscapeUnits = (envelope.maxRetreatSpeedMs * dt) / metresPerUnit
    moveTo = length(escapeVec) <= maxEscapeUnits
      ? safePos
      : clampToField(add(view.drone, scale(normalise(escapeVec), maxEscapeUnits)))
    memory.velocityMs = scale(sub(moveTo, view.drone), metresPerUnit / dt)
  }

  // Distance-compensated minimal-cue directional speaker with cue-fatigue cutoff.
  let speaker: SpeakerCommand = { active: false, spl1mDb: 0, cue: 'none' }
  const quietNight = isQuietHours(view.localHour)
  const speakerPermitted = envelope.allowSpeaker
    && !quietNight
    && !memory.speakerFatigued
    && (memory.phase === 'drive' || memory.phase === 'probe' || memory.phase === 'gate_balk_sweep')
    && !easing
    && distress.peak < 0.30
    && distress.frozenIndices.length === 0
    && !arrived
    && !abort

  const rotorOnlySplDb = receivedSplDb(
    moveTo,
    nextAltitudeM,
    nearestAnimalPos,
    metresPerUnit,
    {
      horizontalVelMs: memory.velocityMs,
      verticalVelMs: memory.verticalVelMs,
      accelMs2,
      jerkMs3,
      windMs: view.windMs,
      surface: view.surface,
    },
  )

  const speakerSurfaceOffsetDb = view.surface === 'concrete' ? 1.0 : view.surface === 'soil' ? 0.25 : 0
  let speakerWindOffsetDb = 0
  if (view.windMs && nearestAnimalPos) {
    const dx = nearestAnimalPos.x - moveTo.x
    const dy = nearestAnimalPos.y - moveTo.y
    const gLen = dmath.hypot(dx, dy)
    if (gLen > 1e-6) {
      const towardMs = (view.windMs.x * dx + view.windMs.y * dy) / gLen
      speakerWindOffsetDb = clamp(towardMs * 0.75, -3.5, 5.5) * 0.8
    }
  }
  const speakerPropOffsetDb = speakerWindOffsetDb + speakerSurfaceOffsetDb

  const quietSpeakerMaxDb = envelope.maxReceivedSplDb - 6.3
  if (!speakerPermitted) {
    memory.speakerActiveSeconds = 0
    memory.speakerCooldownSeconds += dt
  }
  else if (memory.speakerActiveSeconds > 0) {
    memory.speakerActiveSeconds = Math.max(0, memory.speakerActiveSeconds - dt)
    const compensatedSpl = distanceCompensatedSpeakerSplDb(
      closestApproachM,
      rotorOnlySplDb,
      quietSpeakerMaxDb,
      40,
      speakerPropOffsetDb,
    )
    if (compensatedSpl > 0)
      speaker = { active: true, spl1mDb: compensatedSpl, cue: 'soft_call' }

    if (memory.speakerActiveSeconds === 0) {
      memory.speakerCooldownSeconds = 0
      if (corridorProgressMs < 0.15) {
        memory.unansweredSpeakerCues++
        if (memory.unansweredSpeakerCues >= 3)
          memory.speakerFatigued = true
      }
      else {
        memory.unansweredSpeakerCues = 0
      }
    }
  }
  else {
    memory.speakerCooldownSeconds += dt
    if (
      memory.speakerCooldownSeconds >= 16
      && corridorProgressMs < effectiveMaxWalkMs * 0.25
      && view.mobSpeedMs < effectiveMaxWalkMs * 0.30
    ) {
      const compensatedSpl = distanceCompensatedSpeakerSplDb(
        closestApproachM,
        rotorOnlySplDb,
        quietSpeakerMaxDb,
        40,
        speakerPropOffsetDb,
      )
      if (compensatedSpl > 0) {
        memory.speakerActiveSeconds = 2.0
        memory.speakerCooldownSeconds = 0
        memory.speakerCueCount++
        speaker = { active: true, spl1mDb: compensatedSpl, cue: 'soft_call' }
      }
    }
  }

  const finalSplDb = receivedSplDb(
    moveTo,
    nextAltitudeM,
    nearestAnimalPos,
    metresPerUnit,
    {
      horizontalVelMs: memory.velocityMs,
      verticalVelMs: memory.verticalVelMs,
      accelMs2,
      jerkMs3,
      windMs: view.windMs,
      speakerSpl1mDb: speaker.spl1mDb,
      surface: view.surface,
    },
  )

  const nearLivestock = closestApproachM < 120

  return {
    moveTo,
    altitudeM: Number(nextAltitudeM.toFixed(1)),
    speedMs: Number(length(memory.velocityMs).toFixed(2)),
    verticalRateMs: Number(memory.verticalVelMs.toFixed(2)),
    standoffM: Number(trueSlantStandoffM.toFixed(1)),
    receivedSplDb: Number(finalSplDb.toFixed(1)),
    phase: memory.phase,
    maneuver: memory.maneuver,
    speaker,
    visualStealth: {
      downwardLedsOff: nearLivestock,
      strobeSuppressed: nearLivestock,
    },
    distress,
    abort,
    arrived,
  }
}
