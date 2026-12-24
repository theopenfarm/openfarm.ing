/** What the herding controller sees each tick, what it remembers between ticks, and what it orders. */

import type { GroundSurface } from './acoustics'
import type { DistressReading, Track } from './distress'
import type { Breach, BreachMemory, LivestockSpecies } from './envelope'
import type { PerceptionWeather, TerrainFeature } from './environment'
import type { Ring, Vec } from './geometry'
import type { Corridor } from './planner'
import { receivedSplDb } from './acoustics'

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
