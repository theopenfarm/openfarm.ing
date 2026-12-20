/**
 * A modelled paddock with animals in it, so the controller can be watched and
 * asserted on without a drone, a field or a mob of somebody's cattle.
 *
 * Realistic physical and ethological behaviours modelled emergently:
 *  - **Aeroacoustics & optical looming**: animals react not only to slant
 *    range, but also to received rotor/speaker sound pressure (dB(A)) and fast
 *    closing speed. A loud climb or 12 m/s sprint spooks the mob; slow, quiet
 *    flight keeps them calm.
 *  - **Persistent arousal & social fear contagion**: frightened animals retain
 *    adrenaline for tens of seconds (expanding their flight zone) and spread
 *    alarm to nearby neighbours.
 *  - **Real internal fences & gate funnel**: animals must actually pass through
 *    the gate opening between `fromBlock` and `toBlock` rather than walking
 *    across solid paddock fences.
 *  - **Heterogeneous herds**: natural variation in walk speed and shyness,
 *    plus optional bonded mother-offspring pairs, immobile/lame individuals,
 *    defensive animals approaching the drone, wind, sun shadows, external
 *    startles, and realistic tracker jitter/dropout.
 *
 * Pure and deterministic: no `Date`, no `Math.random` anywhere.
 */

import type { GroundSurface } from './acoustics'
import type { Breach, Envelope, EnvelopeContext, LivestockSpecies, PressureProfile, VulnerabilityFlags } from './envelope'
import type { HerdPriorKnowledge, PerceptionWeather, TerrainFeature } from './environment'
import type { DistressReading, Track } from './distress'
import type { FleetMemory } from './fleet'
import type { Ring, Vec } from './geometry'
import type { AirspaceObstacle, DogManeuver, GateStatus, ObstacleTrack, PastureAttractor, PilotMemory, PilotPhase, SpeakerCommand } from './pilot'
import type { Corridor } from './planner'
import type { MoveWelfareReport } from './welfare-report'
import { combineSplDb, combineTwoSplDb, maxShearSafeAltitudeM, receivedSplDb, receivedSplFromSourceDb, sourceRotorSplDb } from './acoustics'
import { assessDistress, gateCrowdDensityPerM2, smoothTurn } from './distress'
import { envelopeFor } from './envelope'
import {
  computeBatteryDrainPct,
  computeRthReservePct,
  hasTerrainLineOfSight,
  perceptionDegradationFromWeather,
  terrainDownhillGradeAt,
} from './environment'
import { commandFleet, freshFleetMemory } from './fleet'
import {
  add,
  centroid,
  clamp,
  clampToField,
  closestPointOnRing,
  distance,
  distanceToNearestRing,
  dot,
  groundShadowPosition,
  length,
  normalise,
  outwardNormalFromRing,
  pointInRing,
  ringCentroid,
  rng,
  rotate,
  scale,
  SpatialGrid,
  sub,
  vec,
} from './geometry'
import { command, extractPriorKnowledge, freshMemory } from './pilot'
import { LAUNCH_STANDOFF_MULTIPLE, launchPosition, planChainedCorridor, planCorridor } from './planner'
import { FlightRecorder } from './recorder'
import { TrackFilter } from './tracker'
import { buildWelfareReport, createTelemetry, updateTelemetry } from './welfare-report'
import * as dmath from './detmath'

export interface Hazard {
  ring: Ring
  /** What it is, in the words the map labels it with. */
  label: string
}

export type AnimalFormation =
  | 'cluster'
  | 'scattered'
  | 'split_pockets'
  | 'fence_drift'
  | 'corner_grazing'
  | 'wide_band'

export const RANDOM_FORMATIONS: readonly AnimalFormation[] = [
  'scattered',
  'split_pockets',
  'fence_drift',
  'corner_grazing',
  'wide_band',
]

export function pickRandomFormation(seed: number): AnimalFormation {
  const r = rng((Math.abs(Math.floor(seed)) ^ 0x5F3759DF) >>> 0)
  const idx = Math.floor(r() * RANDOM_FORMATIONS.length)
  return RANDOM_FORMATIONS[idx] ?? 'scattered'
}

export function formationLabel(formation: AnimalFormation): string {
  switch (formation) {
    case 'scattered':
      return 'Scattered across paddock'
    case 'split_pockets':
      return 'Split grazing pockets'
    case 'fence_drift':
      return 'Fence-line drift'
    case 'corner_grazing':
      return 'Corner bunch & strays'
    case 'wide_band':
      return 'Diagonal grazing band'
    default:
      return 'Default formation'
  }
}

export interface World {
  slug: string
  name: string
  /** One line, what this scenario is for. */
  brief: string
  /** The whole playground, both blocks and everything between them. */
  extent: Ring
  fromBlock: Ring
  toBlock: Ring
  /** The opening between the two blocks. */
  gate: Vec
  /** Gate mouth width in metres (defaults to 22 m for standard, narrower for bottlenecks). */
  gateWidthM?: number
  hazards: Hazard[]
  /** How many metres one unit of normalised space is worth. */
  metresPerUnit: number
  head: number
  profile: PressureProfile
  /** Species of this mob (defaults to cattle). */
  species?: LivestockSpecies
  /** Optional physiological vulnerability flags. */
  vulnerabilities?: VulnerabilityFlags
  /** Share of the mob that is flighty, 0..1. */
  skittish?: number
  /** Share of the mob that are bonded juveniles (lambs/calves at foot), 0..0.5. */
  juvenileShare?: number
  /** Count of stationary / lame individuals that will not move with the mob. */
  immobileCount?: number
  /** Count of defensive/curious animals that turn toward the aircraft when close. */
  defensiveCount?: number
  /** Optional tick at which an external startle (e.g. slammed gate / tractor) spooks the herd. */
  externalStartleTick?: number
  /** Ambient wind velocity in m/s (direction wind blows toward). */
  windMs?: Vec
  /** Optional stochastic wind-gust standard deviation in m/s (Ornstein-Uhlenbeck turbulence). */
  windGustStdMs?: number
  /** Optional ground footing condition affecting traction, safe walk stride, and slip stress. */
  footing?: 'dry' | 'wet' | 'muddy' | 'icy'
  /** Optional sun azimuth/elevation (radians) for ground-shadow startle simulation. */
  sunAzimuthRad?: number
  sunElevationRad?: number
  /** Optional local hour 0..23 for quiet-hours checks. */
  localHour?: number
  /** Optional tracker Gaussian-like position jitter in metres (tests perception robustness). */
  trackerJitterM?: number
  /** Optional per-tick track dropout probability (0..0.5) to test perception resilience. */
  trackerDropoutRate?: number
  /** Terrain slope along the corridor in degrees (+uphill, -downhill). */
  terrainSlopeDeg?: number
  /** Ground surface beneath the mob for acoustic reflections. */
  surface?: GroundSurface
  /** Optional pasture attractors (water trough, shade, feeder). */
  attractors?: PastureAttractor[]
  /** Optional hesitation strength (0..1) right at the gate mouth (gate balking). */
  gateBalkStrength?: number
  /** Optional timed non-livestock visit (stockman/dog/vehicle entering mid-move). */
  humanVisit?: { startTick: number, endTick: number, position: Vec, kind: ObstacleTrack['kind'] }
  /** Enable cooperative two-drone Driver + Flank-Guard mode. */
  fleet?: boolean
  /** Physical gate status (`closed` triggers immediate abort before driving). */
  gateStatus?: GateStatus
  /** 3D airspace obstacles (power lines, tall trees, barns) aircraft must avoid. */
  airspaceObstacles?: AirspaceObstacle[]
  /** Optional camera horizontal FOV in degrees for frustum coverage altitude floor. */
  cameraFovDeg?: number
  /** Ambient air temperature in Celsius (midday thermal crossover check). */
  ambientTempC?: number
  /** Dry/dusty ground flag (enforces rotor downwash altitude floor). */
  dryDustyGround?: boolean
  /** Optional detached stray pockets to start scattered away from the main mob. */
  strayPockets?: { center: Vec, count: number }[]
  /** Optional dynamic mid-move breakaway sprinters lured toward a flank grass patch. */
  breakaway?: { count: number, target: Vec, startTick: number, endTick: number }
  /** Initial animal spatial formation inside `fromBlock` (defaults to canonical `'cluster'`). */
  formation?: AnimalFormation
  /** Optional starting aircraft battery percentage (defaults to 100%). */
  initialBatteryPct?: number
  /** Optional starting wingman battery percentage in Brace fleet mode (defaults to 100%). */
  wingmanInitialBatteryPct?: number
  /** Optional learned per-herd prior knowledge from previous calm moves. */
  priorKnowledge?: HerdPriorKnowledge
  /** Optional 2D topographic hills/ridges/gullies for realistic rolling-terrain physics. */
  terrainFeatures?: TerrainFeature[]
  /** When true, hills/ridges in `terrainFeatures` can occlude animal tracks from low-altitude line of sight. */
  losOcclusion?: boolean
  /** Optional weather conditions degrading optical/thermal tracking confidence. */
  perceptionWeather?: PerceptionWeather
  /** Optional intermediate chained paddock blocks & gates for multi-gate / laneway moves. */
  chainedGates?: { block: Ring, gate: Vec, gateWidthM?: number }[]
  seed: number
}

export interface Animal {
  id: number
  x: number
  y: number
  vx: number
  vy: number
  prevVx: number
  prevVy: number
  /** Smoothed heading change, radians per second. */
  turn: number
  /** Persistent fear / adrenaline level, 0..1. */
  arousal: number
  /** A flighty one. Bigger flight zone, harder reaction to the same pressure. */
  flighty: boolean
  /** Natural individual walking speed multiplier, ~0.86..1.14. */
  paceFactor: number
  /** Natural individual flight-zone multiplier, ~0.88..1.15. */
  zoneFactor: number
  /** Natural flock leadership weight (1.0 normal, ~2.3 for bellwether ewes / boss cows). */
  leaderWeight: number
  /** True when this animal has breakaway curiosity toward `world.breakaway.target`. */
  breakawayCuriosity: boolean
  /** Adult or juvenile (lamb/calf). */
  sizeClass: 'adult' | 'juvenile'
  /** Optional index of bonded mother/offspring partner. */
  bondedTo: number
  /** Stationary/lame individual that stays put. */
  immobile: boolean
  /** Defensive or curious individual that walks toward a close aircraft. */
  defensive: boolean
}

export type SimStatus = 'driving' | 'arrived' | 'aborted'

export interface SimState {
  tick: number
  animals: Animal[]
  drone: Vec
  /** Previous drone position, for computing true physical velocity/acceleration. */
  droneVelMs: Vec
  /** Height above ground, in metres. */
  altitudeM: number
  /** Vertical speed in m/s (+up, -down). */
  verticalVelMs: number
  /** Active pilot behavioral phase. */
  phase: PilotPhase
  /** Active stockdog maneuver executed on this tick. */
  maneuver: DogManeuver
  /** Active speaker command. */
  speaker: SpeakerCommand
  /** Estimated A-weighted received sound level at the nearest animal, dB(A). */
  receivedSplDb: number
  /** Peak received sound level recorded across the move, dB(A). */
  peakReceivedSplDb: number
  /** Peak horizontal drone speed recorded during the move, m/s. */
  peakDroneSpeedMs: number
  corridor: Corridor
  status: SimStatus
  abort: Breach | null
  /** The slant standoff the aircraft is currently holding, in metres. */
  standoffM: number
  /** What the mob is telling us this tick, per animal. */
  distress: DistressReading
  /** Rolling 3-second peak-distress buffer for sustained calmness scoring. */
  recentPeakDistress: number[]
  /** Peak 3-second rolling-mean individual distress across the move. */
  sustainedPeakDistress: number
  /** The highest it had to climb, which the move record keeps. */
  peakAltitudeM: number
  /** How many separate times it had to ease off. */
  easeOffs: number
  /** Mob speed this tick. */
  mobSpeedMs: number
  /** Rolling 3-second mob speed buffer for sustained pace smoothness. */
  recentMobSpeeds: number[]
  /** Peak 3-second rolling-mean mob speed across the move. */
  sustainedPeakMobSpeedMs: number
  /** The worst reading so far, which is what the move record keeps. */
  peakMobSpeedMs: number
  closestApproachM: number
  /** Peak spatial packing density around the active gate mouth (head/m2). */
  peakGateDensityPerM2: number
  driveMinutes: number
  /** Animals still on the block they started from, once the move is over. */
  stragglers: number
  /** Optional cooperative wingman position & height when `world.fleet` is true. */
  wingman?: Vec
  wingmanAltitudeM?: number
  pincerAngleDeg?: number
  /** Launch home coordinate for wind-adjusted Return-To-Home (RTH) energy reserve. */
  home: Vec
  /** Aircraft battery remaining (0..100). */
  batteryPct: number
  /** Current wind-adjusted RTH battery reserve floor (0..100). */
  rthReservePct: number
  /** Optional wingman battery remaining (0..100) when `world.fleet` is true. */
  wingmanBatteryPct?: number
  /** Count of seamless 2-drone Brace low-battery relief swaps performed. */
  braceReliefSwaps: number
  /** Instantaneous wind velocity (m/s) including stochastic gusts when `world.windGustStdMs > 0`. */
  activeWindMs?: Vec
  /** Active non-livestock obstacles on this tick (for map rendering). */
  obstacles: ObstacleTrack[]
  /** Optional Kalman perception filter carried across ticks when jitter/dropout enabled. */
  trackFilter?: TrackFilter
  /** Cooperative fleet memory when `world.fleet` is true. */
  fleetMemory?: FleetMemory
  memory: PilotMemory
  envelope: Envelope
  world: World
}

/** One second per tick, which is the rate a real control loop would run at. */
export const TICK_SECONDS = 1

const FLIGHT_ZONE_M = 85
const PANIC_ZONE_M = 30
const PERSONAL_SPACE_M = 7
const COMPANY_M = 55
const WALK_MS = 1.25
const MAX_SPEED_MS = 3.4
const HAZARD_AVOID_M = 36

const FLIGHTY_ZONE = 1.48
const FLIGHTY_PUSH = 1.82

const COHESION = 0.058
const SEPARATION = 0.088
const ALIGNMENT = 0.042
const THREAT_COHESION = 4.2
const DRONE_PUSH = 0.84
const HAZARD_PUSH = 0.95
const FENCE_PUSH = 0.65
const GRAZE_DRIFT = 0.009
const DAMPING = 0.82

/** Quiet-airframe acoustic threshold above which noise adds fear arousal. */
const NOISE_AROUSAL_THRESHOLD_DB = 48

function toVec(animal: Animal): Vec {
  return { x: animal.x, y: animal.y }
}

function grazingRadiusM(head: number): number {
  return 18 + Math.sqrt(Math.max(head, 1)) * 6
}

/**
 * Resolve the envelope for a World, including species and vulnerabilities.
 */
export function worldEnvelope(world: World): Envelope {
  const hasWeather = world.footing != null
  const ctx: EnvelopeContext | undefined = (world.species || world.vulnerabilities || hasWeather)
    ? {
        species: world.species,
        ...(world.vulnerabilities ?? {}),
        ...(hasWeather ? { weather: { ground: world.footing, temperatureC: world.ambientTempC } } : {}),
      }
    : undefined
  return envelopeFor(world.profile, ctx)
}

function blockBounds(ring: Ring): { minX: number, maxX: number, minY: number, maxY: number } {
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const [x, y] of ring) {
    if (x < minX)
      minX = x
    if (x > maxX)
      maxX = x
    if (y < minY)
      minY = y
    if (y > maxY)
      maxY = y
  }
  return { minX, maxX, minY, maxY }
}

function isSafeFormationPoint(candidate: Vec, world: World): boolean {
  if (!pointInRing(candidate, world.fromBlock))
    return false
  // Keep clear of hazards and the gate throat on initial spawn.
  const gateClearUnits = 20 / Math.max(world.metresPerUnit, 1)
  if (distance(candidate, world.gate) < gateClearUnits)
    return false
  for (const h of world.hazards) {
    if (distanceToNearestRing(candidate, [h.ring]) * world.metresPerUnit < 16)
      return false
  }
  return true
}

function placeFormationPositions(world: World, formation: AnimalFormation, count: number, random: () => number): Vec[] {
  const middle = ringCentroid(world.fromBlock)
  const bounds = blockBounds(world.fromBlock)
  const width = Math.max(bounds.maxX - bounds.minX, 0.08)
  const height = Math.max(bounds.maxY - bounds.minY, 0.08)
  const padX = Math.min(width * 0.14, 0.045)
  const padY = Math.min(height * 0.14, 0.06)
  const minX = bounds.minX + padX
  const maxX = bounds.maxX - padX
  const minY = bounds.minY + padY
  const maxY = bounds.maxY - padY
  const scale2 = Math.max(world.metresPerUnit, 1)

  const sampleSafe = (gen: () => Vec): Vec => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const candidate = gen()
      if (isSafeFormationPoint(candidate, world))
        return candidate
    }
    return middle
  }

  const out: Vec[] = []

  if (formation === 'scattered') {
    // Organic pasture scatter: 5-6 loose grazing knots spread all throughout
    // the origin paddock so animals look genuinely dispersed across the field
    // while keeping natural social grazing company.
    const knotCount = 5 + Math.floor(random() * 2)
    const knots: Vec[] = []
    for (let k = 0; k < knotCount; k++) {
      knots.push(sampleSafe(() => vec(
        minX + random() * (maxX - minX),
        minY + random() * (maxY - minY),
      )))
    }
    const knotRadius = clamp(24 / scale2, 0.022, 0.065)
    for (let i = 0; i < count; i++) {
      const center = knots[i % knots.length] ?? middle
      out.push(sampleSafe(() => {
        const angle = random() * Math.PI * 2
        const r = Math.sqrt(random()) * knotRadius
        return vec(center.x + dmath.cos(angle) * r, center.y + dmath.sin(angle) * r)
      }))
    }
    return out
  }

  if (formation === 'split_pockets') {
    const pocketCount = 2 + Math.floor(random() * 3) // 2, 3, or 4 grazing pockets
    const pockets: Vec[] = []
    for (let p = 0; p < pocketCount; p++) {
      const chosen = sampleSafe(() => {
        const candidate = vec(
          minX + random() * (maxX - minX),
          minY + random() * (maxY - minY),
        )
        // Spread pockets across distinct parts of the paddock.
        if (pockets.some(existing => distance(existing, candidate) < Math.min(width, height) * 0.32))
          return vec(-9, -9)
        return candidate
      })
      pockets.push(chosen)
    }
    const pocketRadius = clamp((14 + Math.sqrt(Math.max(count / pocketCount, 1)) * 4.5) / scale2, 0.015, 0.06)
    for (let i = 0; i < count; i++) {
      const center = pockets[i % pockets.length] ?? middle
      out.push(sampleSafe(() => {
        const angle = random() * Math.PI * 2
        const r = Math.sqrt(random()) * pocketRadius
        return vec(center.x + dmath.cos(angle) * r, center.y + dmath.sin(angle) * r)
      }))
    }
    return out
  }

  if (formation === 'fence_drift') {
    // 0: north fence, 1: south fence, 2: far west back fence
    const edge = Math.floor(random() * 3)
    const wireInset = clamp(28 / scale2, 0.025, 0.06)
    const bandWidth = clamp(26 / scale2, 0.022, 0.06)
    for (let i = 0; i < count; i++) {
      const t = 0.10 + random() * 0.80
      out.push(sampleSafe(() => {
        if (edge === 0)
          return vec(minX + t * (maxX - minX), minY + wireInset + random() * bandWidth)
        if (edge === 1)
          return vec(minX + t * (maxX - minX), maxY - wireInset - random() * bandWidth)
        return vec(minX + wireInset + random() * bandWidth, minY + t * (maxY - minY))
      }))
    }
    return out
  }

  if (formation === 'corner_grazing') {
    const corners: Vec[] = [
      vec(minX + width * 0.14, minY + height * 0.14),
      vec(minX + width * 0.14, maxY - height * 0.14),
      vec(maxX - width * 0.16, minY + height * 0.14),
      vec(maxX - width * 0.16, maxY - height * 0.14),
    ]
    const mainIdx = Math.floor(random() * corners.length)
    const mainCorner = sampleSafe(() => corners[mainIdx]!)
    const oppositeCorner = sampleSafe(() => corners[(mainIdx + 2) % corners.length]!)
    const sideCorner = sampleSafe(() => corners[(mainIdx + 1) % corners.length]!)
    const strayCount = Math.max(3, Math.min(8, Math.floor(count * 0.18)))
    const mainRadius = clamp((16 + Math.sqrt(Math.max(count - strayCount, 1)) * 5) / scale2, 0.02, 0.075)
    const strayRadius = clamp(14 / scale2, 0.012, 0.03)

    for (let i = 0; i < count; i++) {
      const center = i < strayCount
        ? (i % 3 === 0 ? sideCorner : oppositeCorner)
        : mainCorner
      const rMax = i < strayCount ? strayRadius : mainRadius
      out.push(sampleSafe(() => {
        const angle = random() * Math.PI * 2
        const r = Math.sqrt(random()) * rMax
        return vec(center.x + dmath.cos(angle) * r, center.y + dmath.sin(angle) * r)
      }))
    }
    return out
  }

  // 'wide_band': diagonal grazing ribbon stretching across the full paddock
  const flip = random() < 0.5
  const start = vec(minX + width * 0.06, flip ? maxY - height * 0.08 : minY + height * 0.08)
  const end = vec(maxX - width * 0.06, flip ? minY + height * 0.08 : maxY - height * 0.08)
  const dir = normalise(sub(end, start))
  const perp = vec(-dir.y, dir.x)
  const jitterUnits = clamp(22 / scale2, 0.018, 0.05)

  for (let i = 0; i < count; i++) {
    out.push(sampleSafe(() => {
      const t = random()
      const along = add(start, scale(sub(end, start), t))
      const across = (random() * 2 - 1) * jitterUnits
      return add(along, scale(perp, across))
    }))
  }
  return out
}

function scatter(world: World): Animal[] {
  const random = rng(world.seed)
  const middle = ringCentroid(world.fromBlock)
  const radius = grazingRadiusM(world.head) / world.metresPerUnit
  const animals: Animal[] = []
  const formation = world.formation ?? 'cluster'
  const customPositions = formation !== 'cluster'
    ? placeFormationPositions(world, formation, world.head, rng((world.seed ^ 0x9E3779B9) >>> 0))
    : null

  const juvenileCount = Math.min(
    Math.floor(world.head * clamp(world.juvenileShare ?? 0, 0, 0.45)),
    Math.floor(world.head / 2),
  )
  const immobileCount = Math.min(world.immobileCount ?? 0, Math.floor(world.head * 0.15))
  const defensiveCount = Math.min(world.defensiveCount ?? 0, Math.floor(world.head * 0.15))

  while (animals.length < world.head) {
    let placed: Vec | null = null

    if (customPositions) {
      placed = customPositions[animals.length] ?? middle
    }
    else {
      for (let attempt = 0; attempt < 60 && !placed; attempt++) {
        const angle = random() * Math.PI * 2
        const spreadR = Math.sqrt(random()) * radius
        const candidate = vec(middle.x + dmath.cos(angle) * spreadR, middle.y + dmath.sin(angle) * spreadR)

        if (pointInRing(candidate, world.fromBlock))
          placed = candidate
      }
    }

    const at = placed ?? middle
    const index = animals.length
    const isJuvenile = index >= world.head - juvenileCount
    const isImmobile = !isJuvenile && index < immobileCount
    const isDefensive = !isJuvenile && !isImmobile && index < immobileCount + defensiveCount
    const isLeader = !isJuvenile && !isImmobile && !isDefensive && index < immobileCount + defensiveCount + Math.min(4, Math.max(2, Math.floor(world.head * 0.06)))
    const breakCount = world.breakaway?.count ?? 0
    const isBreakaway = !isJuvenile && !isImmobile && !isDefensive && !isLeader
      && breakCount > 0
      && index >= immobileCount + defensiveCount + 4
      && index < immobileCount + defensiveCount + 4 + breakCount

    animals.push({
      id: index + 1,
      x: at.x,
      y: at.y,
      vx: 0,
      vy: 0,
      prevVx: 0,
      prevVy: 0,
      turn: 0,
      arousal: 0,
      flighty: !isImmobile && random() < (world.skittish ?? 0),
      paceFactor: isJuvenile ? 0.78 + random() * 0.12 : 0.90 + random() * 0.20,
      zoneFactor: 0.90 + random() * 0.20,
      leaderWeight: isLeader ? 2.3 : 1.0,
      breakawayCuriosity: isBreakaway,
      sizeClass: isJuvenile ? 'juvenile' : 'adult',
      bondedTo: -1,
      immobile: isImmobile,
      defensive: isDefensive,
    })
  }

  // Optional detached stray pockets (e.g. 4 animals grazing in a far corner
  // and 1 stray down the flank) to verify Border Collie outrun-lift-fetch.
  if (!customPositions && world.strayPockets && world.strayPockets.length > 0) {
    let cursor = immobileCount + defensiveCount
    for (const pocket of world.strayPockets) {
      for (let i = 0; i < pocket.count && cursor < animals.length - juvenileCount; i++, cursor++) {
        const angle = (i / Math.max(pocket.count, 1)) * Math.PI * 2
        const r = (i === 0 ? 0 : 4 + (i % 3) * 2.5) / world.metresPerUnit
        const px = pocket.center.x + dmath.cos(angle) * r
        const py = pocket.center.y + dmath.sin(angle) * r
        if (pointInRing(vec(px, py), world.fromBlock)) {
          animals[cursor]!.x = px
          animals[cursor]!.y = py
        }
      }
    }
  }

  // Pair each juvenile with an adult mother and place it right beside her.
  for (let i = 0; i < juvenileCount; i++) {
    const juvIdx = world.head - 1 - i
    const momIdx = immobileCount + defensiveCount + i
    if (momIdx < juvIdx) {
      const mom = animals[momIdx]!
      const juv = animals[juvIdx]!
      mom.bondedTo = juvIdx
      juv.bondedTo = momIdx
      juv.x = mom.x + (random() - 0.5) * (6 / world.metresPerUnit)
      juv.y = mom.y + (random() - 0.5) * (6 / world.metresPerUnit)
    }
  }

  return animals
}

export function createSim(world: World): SimState {
  const animals = scatter(world)
  const envelope = worldEnvelope(world)
  const mob = centroid(animals.map(toVec))

  const corridor = (world.chainedGates && world.chainedGates.length > 0)
    ? planChainedCorridor(
        [world.fromBlock, ...world.chainedGates.map(c => c.block), world.toBlock],
        [world.gate, ...world.chainedGates.map(c => c.gate)],
        world.metresPerUnit,
        {
          exclusions: world.hazards.map(hazard => hazard.ring),
          head: world.head,
        },
      )
    : planCorridor({
        fromBlock: world.fromBlock,
        toBlock: world.toBlock,
        gate: world.gate,
        exclusions: world.hazards.map(hazard => hazard.ring),
        metresPerUnit: world.metresPerUnit,
        head: world.head,
      })

  const fleetMemory = world.fleet ? freshFleetMemory(envelope, world.priorKnowledge) : undefined
  const memory = fleetMemory ? fleetMemory.driver : freshMemory(envelope, world.priorKnowledge)
  // Respect wind-shear altitude ceiling from tick 0 so the aircraft never needs
  // to descend abruptly on tick 1.
  const shearCap = maxShearSafeAltitudeM(world.windMs, envelope.maxWindMs, envelope.maxAltitudeM, envelope.minAltitudeM)
  memory.altitudeM = Math.min(memory.altitudeM, shearCap)
  // Launch outside the herd's rear edge plus standoff margin (not just from
  // the centroid, which drops the aircraft directly over the back of a large
  // 120+ head mob).
  const mobRadius = animals.reduce((r, a) => Math.max(r, distance(toVec(a), mob)), 0)
  const launchOffset = Math.max(
    (envelope.minStandoffM * LAUNCH_STANDOFF_MULTIPLE) / world.metresPerUnit,
    mobRadius + (envelope.minStandoffM * 1.4) / world.metresPerUnit,
  )
  let drone = launchPosition(corridor, mob, launchOffset)
  // Pre-flight cross-wind acoustic launch: when strong wind (> 3 m/s) blows
  // directly from the launch station toward a shy mob, shift the pre-flight
  // entry onto the cross-wind rear flank at shear-safe altitude so first
  // contact never blasts downwind rotor noise into the herd.
  if (world.windMs && length(world.windMs) > 3.0 && envelope.maxReceivedSplDb < 50) {
    const launchToMob = normalise(sub(mob, drone))
    if (dot(world.windMs, launchToMob) > 2.5) {
      const fromMob = sub(drone, mob)
      const crossWindLaunch = clampToField(add(mob, rotate(fromMob, -0.62)))
      if (world.hazards.every(h => !pointInRing(crossWindLaunch, h.ring))) {
        drone = crossWindLaunch
        const windLaunchAlt = clamp(Math.max(memory.altitudeM, Math.min(shearCap - 0.5, envelope.minAltitudeM + 18)), envelope.minAltitudeM, Math.min(shearCap, envelope.maxAltitudeM))
        memory.altitudeM = windLaunchAlt
        memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, windLaunchAlt)
      }
    }
  }
  // On wide paddock-spanning random formations, clamping `drone` to field
  // bounds can place the initial station close to a far-west animal; lift the
  // entry altitude or step outside the nearest animal so tick 0 starts clear
  // of `minStandoffM`.
  if (world.formation && world.formation !== 'cluster') {
    const minGroundM = (pos: Vec): number => {
      let nearest = Number.POSITIVE_INFINITY
      for (const a of animals)
        nearest = Math.min(nearest, distance(toVec(a), pos) * world.metresPerUnit)
      return nearest
    }
    if (dmath.hypot(minGroundM(drone), memory.altitudeM) < envelope.minStandoffM + 8) {
      const candidates = [
        drone,
        clampToField(vec(0.04, 0.06)),
        clampToField(vec(0.04, 0.94)),
        clampToField(vec(0.04, 0.50)),
        clampToField(vec(0.46, 0.06)),
        clampToField(vec(0.46, 0.94)),
      ]
      let best = drone
      let bestGap = minGroundM(drone)
      for (const c of candidates) {
        const g = minGroundM(c)
        if (g > bestGap) {
          bestGap = g
          best = c
        }
      }
      drone = best
      const slantNow = dmath.hypot(bestGap, memory.altitudeM)
      if (slantNow < envelope.minStandoffM + 8) {
        const neededAlt = Math.sqrt(Math.max(0, dmath.pow(envelope.minStandoffM + 10, 2) - dmath.pow(bestGap, 2)))
        memory.altitudeM = clamp(Math.max(memory.altitudeM, neededAlt), envelope.minAltitudeM, Math.min(shearCap, envelope.maxAltitudeM))
      }
    }
  }
  // Pre-flight vertical clearance: if the launch station sits near or over a 3D
  // airspace obstacle (power line or tall canopy), arrive above it safely.
  for (const obs of world.airspaceObstacles ?? []) {
    const gapM = distanceToNearestRing(drone, [obs.ring]) * world.metresPerUnit
    if (gapM < (obs.clearanceM ?? 14) + 18) {
      const safeAlt = Math.min(envelope.maxAltitudeM, obs.maxHeightM + 12)
      if (safeAlt > memory.altitudeM) {
        memory.altitudeM = safeAlt
        memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, safeAlt)
      }
    }
  }
  const launchAltitudeM = memory.altitudeM

  const wingman = world.fleet
    ? clampToField(add(mob, scale(rotate(normalise(sub(drone, mob)), -1.25), launchOffset * 1.15)))
    : undefined
  const wingmanAltitudeM = fleetMemory?.wingmanAltM
  const trackFilter = (world.trackerJitterM || world.trackerDropoutRate || world.perceptionWeather)
    ? new TrackFilter({ alpha: 0.24, beta: 0.08, maxCoastSeconds: 4.5 })
    : undefined

  const nearestGroundM = animals.length === 0
    ? 0
    : Math.min(...animals.map(a => distance(toVec(a), drone))) * world.metresPerUnit
  const initialClosestM = dmath.hypot(nearestGroundM, launchAltitudeM)
  const initialSplDb = receivedSplDb(
    drone,
    launchAltitudeM,
    mob,
    world.metresPerUnit,
    { horizontalVelMs: vec(0, 0), verticalVelMs: 0, accelMs2: 0, windMs: world.windMs },
  )

  return {
    tick: 0,
    animals,
    drone,
    droneVelMs: vec(0, 0),
    altitudeM: launchAltitudeM,
    verticalVelMs: 0,
    phase: memory.phase,
    maneuver: memory.maneuver,
    speaker: { active: false, spl1mDb: 0, cue: 'none' },
    receivedSplDb: Number(initialSplDb.toFixed(1)),
    peakReceivedSplDb: Number(initialSplDb.toFixed(1)),
    peakDroneSpeedMs: 0,
    corridor,
    status: 'driving',
    abort: null,
    standoffM: envelope.minStandoffM,
    distress: assessDistress([], world.metresPerUnit, TICK_SECONDS),
    recentPeakDistress: [],
    sustainedPeakDistress: 0,
    peakAltitudeM: launchAltitudeM,
    easeOffs: 0,
    mobSpeedMs: 0,
    recentMobSpeeds: [],
    sustainedPeakMobSpeedMs: 0,
    peakMobSpeedMs: 0,
    closestApproachM: initialClosestM,
    peakGateDensityPerM2: gateCrowdDensityPerM2(animals, world.gate, world.metresPerUnit),
    driveMinutes: 0,
    stragglers: 0,
    wingman,
    wingmanAltitudeM,
    pincerAngleDeg: world.fleet ? 72 : undefined,
    home: drone,
    batteryPct: clamp(world.initialBatteryPct ?? 100, 1, 100),
    rthReservePct: computeRthReservePct(drone, drone, world.metresPerUnit, world.windMs),
    wingmanBatteryPct: world.fleet ? clamp(world.wingmanInitialBatteryPct ?? 100, 1, 100) : undefined,
    braceReliefSwaps: 0,
    activeWindMs: world.windMs ? { ...world.windMs } : undefined,
    obstacles: [],
    trackFilter,
    fleetMemory,
    memory,
    envelope,
    world,
  }
}

/** The animals as the controller sees them: positions, velocities, turn rates. */
export function tracksOf(
  animals: Animal[],
  world?: World,
  random?: () => number,
  drone?: Vec,
  altitudeM?: number,
): Track[] {
  const weatherDeg = perceptionDegradationFromWeather(world?.perceptionWeather)
  const perceptionActive = Boolean(world?.trackerJitterM || world?.trackerDropoutRate || world?.perceptionWeather)
  const twilightExtraJitterM = perceptionActive && world?.localHour != null && (world.localHour < 6 || world.localHour >= 20) ? 0.6 : 0
  const thermalCrossoverDropout = perceptionActive && world?.ambientTempC != null && world.ambientTempC >= 33 && world.ambientTempC <= 38 ? 0.05 : 0
  const totalJitterM = (world?.trackerJitterM ?? 0) + weatherDeg.extraJitterM + twilightExtraJitterM
  const jitterUnits = totalJitterM > 0 && world && world.metresPerUnit > 0
    ? totalJitterM / world.metresPerUnit
    : 0
  const dropout = clamp((world?.trackerDropoutRate ?? 0) + weatherDeg.extraDropoutRate + thermalCrossoverDropout, 0, 0.5)
  const checkLos = Boolean(world?.losOcclusion && drone && altitudeM != null && world.terrainFeatures && world.terrainFeatures.length > 0)

  const tracks: Track[] = []
  for (const animal of animals) {
    if (checkLos && !hasTerrainLineOfSight(drone!, altitudeM!, animal, world!.metresPerUnit, world!.terrainFeatures!))
      continue
    if (dropout > 0 && random && random() < dropout)
      continue
    const jx = jitterUnits > 0 && random ? (random() - 0.5) * 2 * jitterUnits : 0
    const jy = jitterUnits > 0 && random ? (random() - 0.5) * 2 * jitterUnits : 0

    tracks.push({
      id: animal.id,
      position: { x: animal.x + jx, y: animal.y + jy },
      velocity: { x: animal.vx, y: animal.vy },
      prevVelocity: { x: animal.prevVx, y: animal.prevVy },
      turnRate: animal.turn,
      sizeClass: animal.sizeClass,
    })
  }
  return tracks
}

/**
 * Internal paddock fence force: keeps animals from walking through the solid
 * fence dividing `fromBlock` and `toBlock` except through the gate lane.
 *
 * The open gate passage runs along the axis connecting the two blocks, centred
 * on `world.gate` with width `gateWidthM`. Anywhere outside that lateral lane
 * in the dividing strip is solid fence that keeps stock inside their block and
 * funnels them smoothly toward the opening.
 */
function fenceForce(here: Vec, world: World): Vec {
  const scale2 = world.metresPerUnit
  const gateHalfWidth = ((world.gateWidthM ?? 24) * 0.5) / scale2
  const inFrom = pointInRing(here, world.fromBlock)
  const inTo = pointInRing(here, world.toBlock)
  const inChained = world.chainedGates?.some(c => pointInRing(here, c.block)) ?? false

  if (inFrom || inTo || inChained) {
    if (!pointInRing(here, world.extent))
      return scale(normalise(sub(ringCentroid(world.extent), here)), FENCE_PUSH)
    return vec(0, 0)
  }

  // Check if the animal is inside any open gateway passage between chained blocks.
  const blockChain: Ring[] = world.chainedGates && world.chainedGates.length > 0
    ? [world.fromBlock, ...world.chainedGates.map(c => c.block), world.toBlock]
    : [world.fromBlock, world.toBlock]
  const gateChain: { pos: Vec, halfW: number }[] = world.chainedGates && world.chainedGates.length > 0
    ? [
        { pos: world.gate, halfW: gateHalfWidth },
        ...world.chainedGates.map(c => ({ pos: c.gate, halfW: ((c.gateWidthM ?? world.gateWidthM ?? 24) * 0.5) / scale2 })),
      ]
    : [{ pos: world.gate, halfW: gateHalfWidth }]

  for (let gi = 0; gi < gateChain.length; gi++) {
    const g = gateChain[gi]!
    const prevBlock = blockChain[gi]!
    const nextBlock = blockChain[gi + 1]!
    const axis = normalise(sub(ringCentroid(nextBlock), ringCentroid(prevBlock)))
    const perp = axis.x === 0 && axis.y === 0 ? vec(0, 1) : vec(-axis.y, axis.x)
    const rel = sub(here, g.pos)
    const lateralFromGate = Math.abs(dot(rel, perp))
    const alongFromGate = Math.abs(dot(rel, axis))
    const laneHalfLength = Math.max(distance(ringCentroid(prevBlock), ringCentroid(nextBlock)) * 0.35, 0.08)

    if (lateralFromGate <= g.halfW && alongFromGate <= laneHalfLength)
      return vec(0, 0)
  }

  // Solid fence beside the gate: cancel penetration smoothly and funnel along
  // the fence line toward the nearest gate mouth rather than kicking animals backwards.
  let nearestBlockPoint = closestPointOnRing(here, world.fromBlock).point
  let nearestBlockDist = closestPointOnRing(here, world.fromBlock).distance
  for (let bi = 1; bi < blockChain.length; bi++) {
    const hit = closestPointOnRing(here, blockChain[bi]!)
    if (hit.distance < nearestBlockDist) {
      nearestBlockDist = hit.distance
      nearestBlockPoint = hit.point
    }
  }
  let nearestGate = world.gate
  let nearestGateDist = distance(here, world.gate)
  for (let gi = 1; gi < gateChain.length; gi++) {
    const d = distance(here, gateChain[gi]!.pos)
    if (d < nearestGateDist) {
      nearestGateDist = d
      nearestGate = gateChain[gi]!.pos
    }
  }
  const backIn = normalise(sub(nearestBlockPoint, here))
  const towardGate = normalise(sub(nearestGate, here))
  return add(scale(backIn, FENCE_PUSH * 0.65), scale(towardGate, FENCE_PUSH * 0.75))
}

interface AnimalForceResult {
  steer: Vec
  arousal: number
}

interface TickAccelContext {
  driverRotorSourceDb: number
  wingmanRotorSourceDb: number
  speakerSpl1mDb: number
  speakerCueCount: number
  slopeAxis: Vec
  slopeForceScale: number
  activeWindMs?: Vec
}

function accelerate(
  animal: Animal,
  index: number,
  animals: Animal[],
  spatialGrid: SpatialGrid,
  drone: Vec,
  droneVelMs: Vec,
  altitudeM: number,
  wingman: Vec | undefined,
  wingmanAltitudeM: number | undefined,
  ctx: TickAccelContext,
  shadowPos: Vec | null,
  externalStartle: boolean,
  tick: number,
  world: World,
  random: () => number,
): AnimalForceResult {
  // Stationary/lame animal remains where it is (tests non-harassment & reporting).
  if (animal.immobile)
    return { steer: vec(0, 0), arousal: animal.arousal * 0.9 }

  const scale2 = world.metresPerUnit
  const here = animal
  const hx = here.x
  const hy = here.y

  let steer = vec(0, 0)
  let neighbours = 0
  let leaderWeightSum = 0
  let flockX = 0
  let flockY = 0
  let headingX = 0
  let headingY = 0
  let neighbourPanic = 0

  const companyUnitsSq = (COMPANY_M / scale2) * (COMPANY_M / scale2)
  // O(N) spatial-grid neighbour query (zero per-animal array allocations).
  spatialGrid.forEachNearby(here, (j) => {
    if (j === index)
      return
    const other = animals[j]!
    const dx = hx - other.x
    const dy = hy - other.y
    const distSq = dx * dx + dy * dy
    if (distSq >= companyUnitsSq)
      return
    const distUnits = dmath.hypot(dx, dy)
    const gap = distUnits * scale2

    if (gap < PERSONAL_SPACE_M && distUnits > 1e-6) {
      const inv = 1 / distUnits
      const sep = SEPARATION * (1 - gap / PERSONAL_SPACE_M) * (gap < 2.2 ? 2.2 : 1)
      steer.x += dx * inv * sep
      steer.y += dy * inv * sep
    }

    if (gap < COMPANY_M) {
      neighbours++
      const lw = other.leaderWeight
      leaderWeightSum += lw
      flockX += other.x
      flockY += other.y
      // Natural flock leaders (bellwether ewes / boss cows) carry stronger alignment pull.
      headingX += other.vx * lw
      headingY += other.vy * lw
      if (other.arousal > 0.45)
        neighbourPanic = Math.max(neighbourPanic, other.arousal * (1 - gap / COMPANY_M))
    }
  })

  // Mother-offspring bonding force: pairs stay tightly together and wait for each other.
  let separationAnxiety = 0
  if (animal.bondedTo >= 0 && animal.bondedTo < animals.length) {
    const partner = animals[animal.bondedTo]!
    const partnerGapM = distance(here, partner) * scale2
    if (partnerGapM > 6) {
      const towardPartner = normalise(sub(partner, here))
      const pull = animal.sizeClass === 'juvenile' ? 0.34 : 0.24
      steer = add(steer, scale(towardPartner, pull * clamp(partnerGapM / 18, 0.3, 1.5)))
      if (partnerGapM > 30)
        separationAnxiety = clamp((partnerGapM - 30) / 45, 0, 0.12)
    }
  }

  // Aircraft geometric, acoustic, looming, and shadow pressure.
  const groundGap = distance(here, drone) * scale2
  const droneGap = dmath.hypot(groundGap, altitudeM)

  const windNow = ctx.activeWindMs ?? world.windMs
  const driverSplDb = receivedSplFromSourceDb(
    drone,
    altitudeM,
    here,
    scale2,
    ctx.driverRotorSourceDb,
    windNow,
    world.surface,
    ctx.speakerSpl1mDb,
  )
  const wingmanSplDb = wingman && wingmanAltitudeM != null
    ? receivedSplFromSourceDb(
        wingman,
        wingmanAltitudeM,
        here,
        scale2,
        ctx.wingmanRotorSourceDb,
        windNow,
        world.surface,
        0,
      )
    : 0
  const animalSplDb = wingmanSplDb > 0 ? combineTwoSplDb(driverSplDb, wingmanSplDb) : driverSplDb

  // Optical looming: closing speed of drone toward this animal.
  const toAnimalDir = groundGap > 1e-4 ? normalise(sub(here, drone)) : vec(0, 0)
  const closingSpeedMs = Math.max(0, dot(droneVelMs, toAnimalDir))
  const loomingFactor = closingSpeedMs > 1.8 && droneGap < FLIGHT_ZONE_M * 1.4
    ? clamp((closingSpeedMs - 1.8) / 5.0, 0, 1)
    : 0

  // Shadow startle: if the aircraft's ground shadow lands within 14 m of the animal.
  const shadowStartle = shadowPos && distance(here, shadowPos) * scale2 < 14 ? 0.35 : 0

  // Arousal rises on acoustic spike, looming, close intrusion, shadow, contagion, or external startle.
  const acousticExcess = Math.max(0, animalSplDb - NOISE_AROUSAL_THRESHOLD_DB) / 14
  // Shy mobs, mothers with young at foot, and horses have naturally wider
  // protective flight zones than calm or standard dry cattle.
  const profileFlightZoneM = world.species === 'horses'
    ? FLIGHT_ZONE_M * 1.95
    : (world.profile === 'shy' || world.vulnerabilities?.hasYoungAtFoot)
        ? FLIGHT_ZONE_M * 1.32
        : world.profile === 'calm'
          ? FLIGHT_ZONE_M * 0.92
          : FLIGHT_ZONE_M
  const baseZone = profileFlightZoneM * animal.zoneFactor * (animal.flighty ? FLIGHTY_ZONE : 1)
  const effectiveZone = baseZone * (1 + 0.32 * animal.arousal)
  const intrusion = clamp(1 - droneGap / effectiveZone, 0, 1)

  // Footing slip-stress: pushing animals quickly on muddy or icy footing raises anxiety.
  const animalSpeedNowMs = dmath.hypot(animal.vx, animal.vy) * (scale2 / TICK_SECONDS)
  const slipArousal = (world.footing === 'muddy' || world.footing === 'icy') && animalSpeedNowMs > (world.footing === 'icy' ? 0.7 : 0.95)
    ? clamp((animalSpeedNowMs - 0.7) * 0.12, 0, 0.16)
    : 0

  const arousalGain = (
    acousticExcess * 0.16
    + loomingFactor * 0.42
    + (droneGap < PANIC_ZONE_M ? 0.30 : 0)
    + (animal.flighty && intrusion > 0.35 ? intrusion * 0.12 : 0)
    // Contagion must stay strictly below decay (0.04 < 0.09) so a startled
    // herd always recovers once the aircraft backs off and removes pressure.
    + neighbourPanic * 0.04
    + shadowStartle
    + separationAnxiety
    + slipArousal
    + (externalStartle ? 0.65 : 0)
  )
  // Adrenaline decays cleanly (~11 s half-life) once threat is removed.
  const nextArousal = clamp(animal.arousal * 0.91 + arousalGain, 0, 1)

  // A protective/curious cow challenges a close aircraft (< 56 m slant); once
  // the aircraft yields laterally and climbs clear, she settles back with the herd.
  if (animal.defensive && droneGap < Math.min(effectiveZone * 0.85, 56) && groundGap > 1e-4) {
    const towardDrone = normalise(sub(drone, here))
    steer = add(steer, scale(towardDrone, DRONE_PUSH * 0.42))
  }
  else if (droneGap < effectiveZone) {
    const reaction = DRONE_PUSH * (animal.flighty ? FLIGHTY_PUSH : 1) * (1 + 0.55 * nextArousal)
    const push = droneGap < PANIC_ZONE_M ? 1 : intrusion * intrusion
    // Acoustic & looming amplify push when the aircraft is loud or charging.
    const kinematicBoost = 1 + clamp(acousticExcess * 0.45 + loomingFactor * 0.8, 0, 1.3)

    const away = groundGap > 1e-6
      ? normalise(sub(here, drone))
      : normalise(vec(random() - 0.5, random() - 0.5))

    // Livestock 300 deg panoramic vision + rear blind spot:
    // If an animal is walking and the aircraft sits dead-center inside its ~28 deg
    // rear blind spot, response efficiency drops slightly (stock hesitate/peek back);
    // pressure cleanly on the rear quarter (15 to 45 deg off tail) drives smoothly.
    let visionEfficiency = 1.0
    const animalSpeed = Math.sqrt(animal.vx * animal.vx + animal.vy * animal.vy)
    if (animalSpeed > (0.35 * TICK_SECONDS) / scale2 && groundGap > 1e-4) {
      const animalHeading = normalise(vec(animal.vx, animal.vy))
      const toDroneDir = scale(away, -1)
      const behindCos = dot(toDroneDir, scale(animalHeading, -1))
      if (behindCos > 0.97) // inside ~14 deg half-angle dead-center blind spot
        visionEfficiency = 0.88
    }

    steer = add(steer, scale(away, reaction * push * kinematicBoost * visionEfficiency))

    // High arousal introduces erratic zig-zag jitter.
    if (nextArousal > 0.45) {
      const jitter = (nextArousal - 0.45) * 0.35
      steer = add(steer, vec((random() - 0.5) * jitter, (random() - 0.5) * jitter))
    }
  }

  // Gentle flank containment pressure from cooperative wingman (holds edge
  // without driving forward aggressively).
  if (wingman && wingmanAltitudeM != null) {
    const wGround = distance(here, wingman) * scale2
    const wSlant = Math.sqrt(wGround * wGround + wingmanAltitudeM * wingmanAltitudeM)
    if (wSlant < effectiveZone && wGround > 1e-6) {
      const wIntrusion = clamp(1 - wSlant / effectiveZone, 0, 1)
      const awayFromWing = normalise(sub(here, wingman))
      steer = add(steer, scale(awayFromWing, DRONE_PUSH * 0.45 * wIntrusion * wIntrusion))
    }
  }

  // Gentle speaker cue provides mild directional awareness at extended range without panicking,
  // tapering softly via acoustic habituation if used repeatedly (5+ cues).
  if (ctx.speakerSpl1mDb > 0 && droneGap < effectiveZone * 1.35 && groundGap > 1e-4 && !animal.defensive) {
    const habituation = 1 / (1 + Math.max(0, ctx.speakerCueCount - 5) * 0.14)
    const away = normalise(sub(here, drone))
    steer = add(steer, scale(away, 0.18 * habituation * (1 - droneGap / (effectiveZone * 1.35))))
  }

  // External startle (e.g. tractor backfire / gate bang) causes sudden scatter burst.
  if (externalStartle) {
    const burstAngle = random() * Math.PI * 2
    steer = add(steer, scale(vec(dmath.cos(burstAngle), dmath.sin(burstAngle)), 0.90))
  }

  // Flocking cohesion (species-modulated: goats bunch less, sheep bunch strongly).
  const speciesCohesionScale = world.species === 'sheep'
    ? 1.25
    : world.species === 'goats'
      ? 0.65
      : 1.0
  const threat = clamp(Math.max(intrusion, nextArousal * 0.7), 0, 1)

  if (neighbours > 0) {
    const middle = vec(flockX / neighbours, flockY / neighbours)
    const pull = COHESION * speciesCohesionScale * (1 + THREAT_COHESION * threat * threat)
    steer = add(steer, scale(normalise(sub(middle, here)), pull))
    // Velocity-proportional alignment: propagates calm walking momentum across
    // a large mob without acting as a self-sustaining thrust engine once the
    // drone backs off and damping slows the herd down.
    const avgHeading = vec(headingX / Math.max(leaderWeightSum, 1), headingY / Math.max(leaderWeightSum, 1))
    const walkStep = (WALK_MS * TICK_SECONDS) / scale2
    const alignScale = clamp(length(avgHeading) / Math.max(walkStep, 1e-6), 0, 1)
    const speciesAlignBoost = (world.species === 'sheep' && world.profile === 'calm') ? 1.12 : 1.0
    steer = add(steer, scale(normalise(avgHeading), ALIGNMENT * speciesAlignBoost * alignScale))
  }

  // Dynamic mid-move breakaway curiosity: stubborn flank individuals try to
  // peel toward a lush grass patch until the sheepdog heads them off!
  if (
    animal.breakawayCuriosity
    && world.breakaway
    && tick >= world.breakaway.startTick
    && tick <= world.breakaway.endTick
    && droneGap > effectiveZone * 0.65
    && pointInRing(here, world.fromBlock)
  ) {
    const toLure = sub(world.breakaway.target, here)
    if (length(toLure) * scale2 > 8)
      steer = add(steer, scale(normalise(toLure), 0.32))
  }

  // Hazards: push perpendicularly off the nearest edge (not centroid).
  for (const hazard of world.hazards) {
    const gap = distanceToNearestRing(here, [hazard.ring]) * scale2
    if (gap < HAZARD_AVOID_M) {
      const away = outwardNormalFromRing(here, hazard.ring)
      steer = add(steer, scale(away, HAZARD_PUSH * (1 - gap / HAZARD_AVOID_M)))
    }
  }

  // Outer extent and internal paddock dividing fence with gate opening.
  steer = add(steer, fenceForce(here, world))

  // Terrain slope effect: 2D topographic heightfield (ridges/gullies) or
  // uniform corridor slope adds gentle gravitational pull downhill and mild
  // metabolic resistance uphill.
  if (world.terrainFeatures && world.terrainFeatures.length > 0) {
    const downhillGrade = terrainDownhillGradeAt(
      here,
      scale2,
      world.terrainFeatures,
      world.terrainSlopeDeg,
      world.fromBlock,
      world.toBlock,
    )
    steer = add(steer, scale(downhillGrade, 0.22))
  }
  else if (ctx.slopeForceScale !== 0) {
    // Negative terrainSlopeDeg = downhill toward destination (+push along axis).
    steer.x += ctx.slopeAxis.x * ctx.slopeForceScale
    steer.y += ctx.slopeAxis.y * ctx.slopeForceScale
  }

  // Pasture attractors: water troughs and shade trees exert stronger pull in warm weather (THI heat stress).
  if (world.attractors && nextArousal < 0.35) {
    const heatScale = (world.ambientTempC != null && world.ambientTempC >= 24)
      ? 1 + clamp((world.ambientTempC - 24) / 8, 0, 2.5)
      : 1
    for (const attractor of world.attractors) {
      const gapM = distance(here, attractor.position) * scale2
      const thermalMult = (attractor.kind === 'water' || attractor.kind === 'shade') ? heatScale : 1
      if (gapM < 32 && gapM > 5)
        steer = add(steer, scale(normalise(sub(attractor.position, here)), 0.04 * thermalMult))
    }
  }

  // Gate-mouth balking hesitation when unfamiliar narrow opening causes pause.
  if (world.gateBalkStrength && world.gateBalkStrength > 0) {
    const gateGapM = distance(here, world.gate) * scale2
    if (gateGapM < 34 && pointInRing(here, world.fromBlock) && intrusion < 0.45) {
      const awayFromGate = normalise(sub(here, world.gate))
      steer = add(steer, scale(awayFromGate, world.gateBalkStrength * 0.14))
    }
  }

  // Grazing drift so an unpressed mob stays naturally alive (goats browse wider).
  const speciesDrift = world.species === 'goats' ? GRAZE_DRIFT * 1.35 : GRAZE_DRIFT
  steer = add(steer, scale(vec(random() - 0.5, random() - 0.5), speciesDrift))

  return { steer, arousal: nextArousal }
}

/**
 * Advance the world one tick.
 */
export function step(state: SimState): SimState {
  const { world } = state
  const scale2 = world.metresPerUnit

  // Seeded from the tick so scrubbing or replaying produces identical output.
  const random = rng(world.seed + state.tick * 7919)
  const perceptionRandom = rng(world.seed + state.tick * 104729 + 31)

  // Deterministic Ornstein-Uhlenbeck wind-gust evolution when `windGustStdMs > 0`.
  let tickWindMs = world.windMs
  if (world.windGustStdMs && world.windGustStdMs > 0) {
    const meanWind = world.windMs ?? vec(0, 0)
    const prevWind = state.activeWindMs ?? meanWind
    const gustRng = rng(world.seed + state.tick * 48611 + 17)
    const theta = 0.25
    const sigma = world.windGustStdMs
    const cap = sigma * 2.5
    const nx = (gustRng() + gustRng() + gustRng() - 1.5) * 1.15
    const ny = (gustRng() + gustRng() + gustRng() - 1.5) * 1.15
    const gx = clamp((prevWind.x - meanWind.x) * (1 - theta) + nx * sigma * 0.65, -cap, cap)
    const gy = clamp((prevWind.y - meanWind.y) * (1 - theta) + ny * sigma * 0.65, -cap, cap)
    tickWindMs = vec(meanWind.x + gx, meanWind.y + gy)
  }

  const rawTracks = tracksOf(state.animals, world, perceptionRandom, state.drone, state.altitudeM)
  const filtered = state.trackFilter
    ? state.trackFilter.update(rawTracks, scale2, TICK_SECONDS)
    : null
  const perceivedTracks = filtered ? filtered.tracks : rawTracks

  const activeObstacles: ObstacleTrack[] = []
  if (world.humanVisit && state.tick >= world.humanVisit.startTick && state.tick <= world.humanVisit.endTick) {
    activeObstacles.push({
      kind: world.humanVisit.kind,
      position: world.humanVisit.position,
    })
  }

  // For multi-gate / laneway moves, feed the active next gate (and its width)
  // to the pilot so `gate_pace`, `gate_post_guard`, and funnel decompression
  // protect EVERY intermediate gate sequentially, not just the final gate.
  let activeGate = world.gate
  let activeGateWidthM = world.gateWidthM ?? 24
  if (world.chainedGates && world.chainedGates.length > 0) {
    const destCenter = ringCentroid(world.toBlock)
    const mobCenter = centroid(state.animals)
    const mobToDestM = distance(mobCenter, destCenter) * scale2
    const orderedGates = [
      { gate: world.gate, gateWidthM: world.gateWidthM ?? 24 },
      ...world.chainedGates.map(c => ({ gate: c.gate, gateWidthM: c.gateWidthM ?? world.gateWidthM ?? 24 })),
    ]
    // Default to the final gate if the mob has passed all earlier gates.
    activeGate = orderedGates[orderedGates.length - 1]!.gate
    activeGateWidthM = orderedGates[orderedGates.length - 1]!.gateWidthM
    for (const entry of orderedGates) {
      const gateToDestM = distance(entry.gate, destCenter) * scale2
      if (mobToDestM > gateToDestM - 24) {
        activeGate = entry.gate
        activeGateWidthM = entry.gateWidthM
        break
      }
    }
  }

  const view = {
    tracks: perceivedTracks,
    drone: state.drone,
    altitudeM: state.altitudeM,
    corridor: state.corridor,
    origin: world.fromBlock,
    destination: world.toBlock,
    gate: activeGate,
    gateWidthM: activeGateWidthM,
    gateStatus: world.gateStatus,
    exclusions: world.hazards.map(hazard => hazard.ring),
    airspaceObstacles: world.airspaceObstacles,
    metresPerUnit: scale2,
    tickSeconds: TICK_SECONDS,
    mobSpeedMs: state.mobSpeedMs,
    driveMinutes: state.driveMinutes,
    expectedHead: world.head,
    species: world.species,
    windMs: tickWindMs,
    ambientTempC: world.ambientTempC,
    dryDustyGround: world.dryDustyGround,
    cameraFovDeg: world.cameraFovDeg,
    sunAzimuthRad: world.sunAzimuthRad,
    sunElevationRad: world.sunElevationRad,
    localHour: world.localHour,
    terrainSlopeDeg: world.terrainSlopeDeg,
    surface: world.surface,
    obstacles: activeObstacles,
    attractors: world.attractors,
    uncertaintySigmaM: filtered?.uncertaintySigmaM ?? 0,
    batteryPct: world.initialBatteryPct != null ? state.batteryPct : undefined,
    rthReservePct: world.initialBatteryPct != null ? state.rthReservePct : undefined,
    perceptionWeather: world.perceptionWeather,
    terrainFeatures: world.terrainFeatures,
  }

  const wingmanRthReservePct = (state.wingman && (world.initialBatteryPct != null || world.wingmanInitialBatteryPct != null))
    ? computeRthReservePct(state.wingman, state.home, scale2, world.windMs)
    : undefined

  const fleetOrder = (state.status === 'driving' && world.fleet && state.fleetMemory && state.wingman)
    ? commandFleet(
        {
          ...view,
          wingman: state.wingman,
          wingmanAltitudeM: state.wingmanAltitudeM ?? (state.altitudeM + 14),
          wingmanBatteryPct: (world.initialBatteryPct != null || world.wingmanInitialBatteryPct != null) ? state.wingmanBatteryPct : undefined,
          wingmanRthReservePct,
        },
        state.envelope,
        state.fleetMemory,
      )
    : null

  const order = fleetOrder
    ? fleetOrder.driver
    : state.status === 'driving'
      ? command(view, state.envelope, state.memory)
      : null

  const abort = order?.abort ?? state.abort
  const status: SimStatus = abort ? 'aborted' : order?.arrived ? 'arrived' : state.status

  let drone = state.drone
  let altitudeM = state.altitudeM
  let wingman = state.wingman
  let wingmanAltitudeM = state.wingmanAltitudeM
  let pincerAngleDeg = state.pincerAngleDeg
  let phase: PilotPhase = order?.phase ?? (abort ? 'abort' : 'arrived')
  let maneuver: DogManeuver = order?.maneuver ?? (abort ? 'abort' : 'arrived')
  let speaker: SpeakerCommand = order && !abort && !order.arrived
    ? order.speaker
    : { active: false, spl1mDb: 0, cue: 'none' }

  if (order && !abort) {
    drone = order.moveTo
    altitudeM = order.altitudeM
    if (fleetOrder) {
      wingman = fleetOrder.wingman.moveTo
      wingmanAltitudeM = fleetOrder.wingman.altitudeM
      pincerAngleDeg = fleetOrder.pincerAngleDeg
    }
  }
  else {
    const mob = centroid(state.animals.map(toVec))
    const away = normalise(sub(state.drone, mob))
    const withdrawDir = away.x === 0 && away.y === 0 ? vec(0, -1) : away
    const target = clampToField(add(mob, scale(withdrawDir, (FLIGHT_ZONE_M * 1.45) / scale2)))
    const toTargetM = scale(sub(target, state.drone), scale2)
    const desiredVel = length(toTargetM) > 1e-4
      ? scale(normalise(toTargetM), Math.min(state.envelope.maxRetreatSpeedMs, length(toTargetM) / TICK_SECONDS))
      : vec(0, 0)
    const dv = sub(desiredVel, state.droneVelMs)
    const maxDv = state.envelope.maxAccelMs2 * TICK_SECONDS
    const nextVel = length(dv) <= maxDv ? desiredVel : add(state.droneVelMs, scale(normalise(dv), maxDv))
    drone = clampToField(add(state.drone, scale(nextVel, TICK_SECONDS / scale2)))
    const maxVz = Math.min(state.envelope.maxClimbRateMs, 0.75)
    const nextVz = clamp(maxVz, state.verticalVelMs - state.envelope.maxAccelMs2 * 0.5, state.verticalVelMs + state.envelope.maxAccelMs2 * 0.5)
    altitudeM = Math.min(state.envelope.maxAltitudeM, state.altitudeM + nextVz * TICK_SECONDS)
    phase = abort ? 'abort' : 'arrived'
    maneuver = abort ? 'abort' : 'arrived'
    speaker = { active: false, spl1mDb: 0, cue: 'none' }
  }

  const swapped = Boolean(fleetOrder?.roleSwapTriggered)
  const prevDriverPos = swapped && state.wingman ? state.wingman : state.drone
  const prevDriverAlt = swapped && state.wingmanAltitudeM != null ? state.wingmanAltitudeM : state.altitudeM
  const prevWingPos = swapped ? state.drone : state.wingman
  const prevWingAlt = swapped ? state.altitudeM : state.wingmanAltitudeM

  const droneVelMs = scale(sub(drone, prevDriverPos), scale2 / TICK_SECONDS)
  const verticalVelMs = (altitudeM - prevDriverAlt) / TICK_SECONDS
  const droneAccelMs2 = swapped
    ? 0
    : dmath.hypot(
        length(sub(droneVelMs, state.droneVelMs)) / TICK_SECONDS,
        (verticalVelMs - state.verticalVelMs) / TICK_SECONDS,
      )

  // Battery discharge & seamless 2-drone Brace relief swap accounting.
  const preDriverBat = swapped && state.wingmanBatteryPct != null ? state.wingmanBatteryPct : state.batteryPct
  const preWingBat = swapped ? state.batteryPct : state.wingmanBatteryPct
  const driverDrain = computeBatteryDrainPct(droneVelMs, verticalVelMs, tickWindMs, TICK_SECONDS)
  const batteryPct = Number(Math.max(0, preDriverBat - driverDrain).toFixed(2))
  const rthReservePct = computeRthReservePct(drone, state.home, scale2, tickWindMs)
  let wingmanBatteryPct = preWingBat
  if (wingman && prevWingPos && preWingBat != null) {
    const wVel = scale(sub(wingman, prevWingPos), scale2 / TICK_SECONDS)
    const wVz = ((wingmanAltitudeM ?? altitudeM) - (prevWingAlt ?? state.altitudeM)) / TICK_SECONDS
    const wDrain = computeBatteryDrainPct(wVel, wVz, tickWindMs, TICK_SECONDS)
    wingmanBatteryPct = Number(Math.max(0, preWingBat - wDrain).toFixed(2))
  }
  const braceReliefSwaps = state.braceReliefSwaps + (swapped ? 1 : 0)

  const shadowPos = (world.sunAzimuthRad != null && world.sunElevationRad != null)
    ? groundShadowPosition(drone, altitudeM, world.sunAzimuthRad, world.sunElevationRad, scale2)
    : null
  const externalStartle = world.externalStartleTick != null && state.tick === world.externalStartleTick

  const footingSpeedFactor = world.footing === 'icy'
    ? 0.62
    : world.footing === 'muddy'
      ? 0.72
      : world.footing === 'wet'
        ? 0.84
        : 1.0
  const maxStep = (MAX_SPEED_MS * footingSpeedFactor * TICK_SECONDS) / scale2
  const spatialGrid = new SpatialGrid(state.animals, COMPANY_M / Math.max(scale2, 1))
  const driverRotorSourceDb = sourceRotorSplDb({
    horizontalVelMs: droneVelMs,
    verticalVelMs,
    accelMs2: droneAccelMs2,
    windMs: tickWindMs,
    surface: world.surface,
  })
  const wingmanRotorSourceDb = wingman && wingmanAltitudeM != null
    ? sourceRotorSplDb({
        horizontalVelMs: vec(0, 0),
        verticalVelMs: 0,
        accelMs2: 0,
        windMs: tickWindMs,
        surface: world.surface,
      })
    : 0
  const hasUniformSlope = !world.terrainFeatures?.length && world.terrainSlopeDeg != null && Math.abs(world.terrainSlopeDeg) > 1
  const accelCtx: TickAccelContext = {
    driverRotorSourceDb,
    wingmanRotorSourceDb,
    speakerSpl1mDb: speaker.active ? speaker.spl1mDb : 0,
    speakerCueCount: state.memory.speakerCueCount,
    slopeAxis: hasUniformSlope ? normalise(sub(ringCentroid(world.toBlock), ringCentroid(world.fromBlock))) : vec(0, 0),
    slopeForceScale: hasUniformSlope ? -dmath.sin((clamp(world.terrainSlopeDeg!, -20, 20) * Math.PI) / 180) * 0.22 : 0,
    activeWindMs: tickWindMs,
  }
  const effectiveDamping = world.footing === 'muddy' || world.footing === 'icy'
    ? 0.86
    : world.species === 'horses'
      ? 0.84
      : DAMPING
  const animals: Animal[] = state.animals.map((animal, index) => {
    const { steer, arousal } = accelerate(
      animal,
      index,
      state.animals,
      spatialGrid,
      drone,
      droneVelMs,
      altitudeM,
      wingman,
      wingmanAltitudeM,
      accelCtx,
      shadowPos,
      externalStartle,
      state.tick,
      world,
      random,
    )

    let vx = (animal.vx + steer.x * ((WALK_MS * footingSpeedFactor * animal.paceFactor * TICK_SECONDS) / scale2)) * effectiveDamping
    let vy = (animal.vy + steer.y * ((WALK_MS * footingSpeedFactor * animal.paceFactor * TICK_SECONDS) / scale2)) * effectiveDamping

    const animalMaxStep = maxStep * (animal.sizeClass === 'juvenile' ? 0.72 : 1.0)
    const speed = Math.sqrt(vx * vx + vy * vy)
    if (speed > animalMaxStep) {
      vx = (vx / speed) * animalMaxStep
      vy = (vy / speed) * animalMaxStep
    }

    return {
      ...animal,
      x: animal.x + vx,
      y: animal.y + vy,
      prevVx: animal.vx,
      prevVy: animal.vy,
      vx,
      vy,
      arousal,
      turn: smoothTurn(animal.turn, { x: animal.vx, y: animal.vy }, { x: vx, y: vy }, 0.25, TICK_SECONDS),
    }
  })

  let speedSum = 0
  let closestApproachM = Number.POSITIVE_INFINITY
  let nearestPos: Vec = animals[0] ?? vec(0.5, 0.5)
  let stragglers = 0
  for (let i = 0; i < animals.length; i++) {
    const a = animals[i]!
    speedSum += Math.sqrt(a.vx * a.vx + a.vy * a.vy)
    const gM = distance(a, drone) * scale2
    const slant = Math.sqrt(gM * gM + altitudeM * altitudeM)
    if (slant < closestApproachM) {
      closestApproachM = slant
      nearestPos = a
    }
    if (pointInRing(a, world.fromBlock))
      stragglers++
  }
  const mobSpeedMs = animals.length === 0 ? 0 : (speedSum / animals.length) * scale2 / TICK_SECONDS
  const recentMobSpeeds = [...state.recentMobSpeeds.slice(-2), mobSpeedMs]
  const rollingMobSpeedMs = recentMobSpeeds.reduce((sum, v) => sum + v, 0) / recentMobSpeeds.length
  const sustainedPeakMobSpeedMs = Math.max(state.sustainedPeakMobSpeedMs, rollingMobSpeedMs)

  const driverSplDb = receivedSplFromSourceDb(
    drone,
    altitudeM,
    nearestPos,
    scale2,
    driverRotorSourceDb,
    tickWindMs,
    world.surface,
    accelCtx.speakerSpl1mDb,
  )
  const stepSplDb = fleetOrder
    ? combineSplDb([driverSplDb, fleetOrder.wingman.receivedSplDb])
    : driverSplDb
  const droneSpeedMs = length(droneVelMs)
  const driving = status === 'driving'

  const stepDistress = order?.distress ?? assessDistress(tracksOf(animals), scale2, TICK_SECONDS, {
    maxWalkMs: state.envelope.maxMobSpeedMs,
    boltSpeedMs: state.envelope.boltSpeedMs,
    drone,
    altitudeM,
  })
  const recentPeakDistress = [...state.recentPeakDistress.slice(-2), stepDistress.peak]
  const rollingDistress = recentPeakDistress.reduce((sum, v) => sum + v, 0) / recentPeakDistress.length
  const sustainedPeakDistress = Math.max(state.sustainedPeakDistress, rollingDistress)
  const stepGateDensity = gateCrowdDensityPerM2(animals, activeGate, scale2)
  const peakGateDensityPerM2 = Math.max(state.peakGateDensityPerM2, stepGateDensity)

  return {
    ...state,
    tick: state.tick + 1,
    animals,
    drone,
    droneVelMs,
    altitudeM,
    verticalVelMs,
    wingman,
    wingmanAltitudeM,
    pincerAngleDeg,
    batteryPct,
    rthReservePct,
    wingmanBatteryPct,
    braceReliefSwaps,
    activeWindMs: tickWindMs,
    obstacles: activeObstacles,
    phase,
    maneuver,
    speaker,
    receivedSplDb: Number(stepSplDb.toFixed(1)),
    peakReceivedSplDb: Number(Math.max(state.peakReceivedSplDb, stepSplDb).toFixed(1)),
    peakDroneSpeedMs: Number(Math.max(state.peakDroneSpeedMs, droneSpeedMs).toFixed(2)),
    status,
    abort,
    standoffM: order?.standoffM ?? state.standoffM,
    distress: stepDistress,
    recentPeakDistress,
    sustainedPeakDistress,
    peakAltitudeM: Math.max(state.peakAltitudeM, altitudeM),
    easeOffs: state.memory.easeOffs,
    mobSpeedMs,
    recentMobSpeeds,
    sustainedPeakMobSpeedMs,
    peakMobSpeedMs: Math.max(state.peakMobSpeedMs, mobSpeedMs),
    closestApproachM: Math.min(state.closestApproachM, closestApproachM),
    peakGateDensityPerM2,
    driveMinutes: driving ? ((state.tick + 1) * TICK_SECONDS) / 60 : state.driveMinutes,
    stragglers,
  }
}

export interface SimOutcome {
  status: SimStatus
  ticks: number
  driveMinutes: number
  peakMobSpeedMs: number
  /** Peak 3-second rolling-mean mob speed across the move (filters 1-tick external shocks). */
  sustainedPeakMobSpeedMs?: number
  closestApproachM: number
  /** The highest the aircraft had to climb to keep the mob settled. */
  peakAltitudeM: number
  /** Peak received A-weighted sound level at the nearest animal, dB(A). */
  peakReceivedSplDb: number
  /** Peak horizontal drone speed commanded during the move, m/s. */
  peakDroneSpeedMs: number
  /** How many separate times it had to ease off. */
  easeOffs: number
  /** Total directional speaker cues emitted. */
  speakerCues: number
  /** Observed flight-zone radius once the mob began moving calmly. */
  observedFlightZoneM: number
  /** The worst individual distress reading seen across the move. */
  peakDistress: number
  /** Peak 3-second rolling-mean individual distress (filters single-tick gatepost blips). */
  sustainedPeakDistress?: number
  /** Peak gate-mouth spatial packing density (head/m2). */
  peakGateDensityPerM2?: number
  /** Remaining aircraft battery percentage at end of move. */
  batteryRemainingPct?: number
  /** Count of seamless 2-drone Brace low-battery relief swaps performed. */
  braceReliefSwaps?: number
  /** Learned per-herd calm-handling knowledge ready to persist for future moves. */
  learnedKnowledge?: HerdPriorKnowledge
  stragglers: number
  /** Animals that finished on the destination block. */
  arrived: number
  abortReason: string
  abortKind: string
  standoffM: number
  corridor: Corridor
  state: SimState
}

/**
 * Run a world to a conclusion.
 */
export function run(world: World, maxTicks = 1800): SimOutcome {
  let state = createSim(world)
  let peakDistress = 0

  while (state.tick < maxTicks && state.status === 'driving') {
    state = step(state)
    peakDistress = Math.max(peakDistress, state.distress.peak)
  }

  const arrived = state.animals.filter(a => pointInRing(toVec(a), world.toBlock)).length

  return {
    status: state.status,
    ticks: state.tick,
    driveMinutes: Number(state.driveMinutes.toFixed(2)),
    peakMobSpeedMs: Number(state.peakMobSpeedMs.toFixed(2)),
    sustainedPeakMobSpeedMs: Number(state.sustainedPeakMobSpeedMs.toFixed(2)),
    closestApproachM: Number(state.closestApproachM.toFixed(1)),
    peakAltitudeM: Number(state.peakAltitudeM.toFixed(1)),
    peakReceivedSplDb: Number(state.peakReceivedSplDb.toFixed(1)),
    peakDroneSpeedMs: Number(state.peakDroneSpeedMs.toFixed(2)),
    easeOffs: state.memory.easeOffs,
    speakerCues: state.memory.speakerCueCount,
    observedFlightZoneM: state.memory.observedFlightZoneM,
    peakDistress: Number(peakDistress.toFixed(3)),
    sustainedPeakDistress: Number(state.sustainedPeakDistress.toFixed(3)),
    peakGateDensityPerM2: Number(state.peakGateDensityPerM2.toFixed(3)),
    batteryRemainingPct: Number(state.batteryPct.toFixed(1)),
    braceReliefSwaps: state.braceReliefSwaps,
    learnedKnowledge: extractPriorKnowledge(state.memory, state.status === 'arrived' ? (world.priorKnowledge?.calmMovesCompleted ?? 0) + 1 : (world.priorKnowledge?.calmMovesCompleted ?? 0)),
    stragglers: state.stragglers,
    arrived,
    abortReason: state.abort?.reason ?? '',
    abortKind: state.abort?.kind ?? '',
    standoffM: state.standoffM,
    corridor: state.corridor,
    state,
  }
}

/**
 * Run a world while recording the black-box narrative timeline and per-animal
 * veterinary health/lameness telemetry, returning both `SimOutcome` and a
 * regulator-ready `MoveWelfareReport`.
 */
export function runWithReport(world: World, maxTicks = 1800): {
  outcome: SimOutcome
  report: MoveWelfareReport
  timeline: string
} {
  let state = createSim(world)
  const recorder = new FlightRecorder()
  const telemetry = createTelemetry(state)
  let peakDistress = 0

  recorder.record(state, TICK_SECONDS)

  while (state.tick < maxTicks && state.status === 'driving') {
    state = step(state)
    peakDistress = Math.max(peakDistress, state.distress.peak)
    updateTelemetry(telemetry, state, TICK_SECONDS)
    recorder.record(state, TICK_SECONDS)
  }

  const arrived = state.animals.filter(a => pointInRing(toVec(a), world.toBlock)).length
  const outcome: SimOutcome = {
    status: state.status,
    ticks: state.tick,
    driveMinutes: Number(state.driveMinutes.toFixed(2)),
    peakMobSpeedMs: Number(state.peakMobSpeedMs.toFixed(2)),
    sustainedPeakMobSpeedMs: Number(state.sustainedPeakMobSpeedMs.toFixed(2)),
    closestApproachM: Number(state.closestApproachM.toFixed(1)),
    peakAltitudeM: Number(state.peakAltitudeM.toFixed(1)),
    peakReceivedSplDb: Number(state.peakReceivedSplDb.toFixed(1)),
    peakDroneSpeedMs: Number(state.peakDroneSpeedMs.toFixed(2)),
    easeOffs: state.memory.easeOffs,
    speakerCues: state.memory.speakerCueCount,
    observedFlightZoneM: state.memory.observedFlightZoneM,
    peakDistress: Number(peakDistress.toFixed(3)),
    sustainedPeakDistress: Number(state.sustainedPeakDistress.toFixed(3)),
    peakGateDensityPerM2: Number(state.peakGateDensityPerM2.toFixed(3)),
    batteryRemainingPct: Number(state.batteryPct.toFixed(1)),
    braceReliefSwaps: state.braceReliefSwaps,
    learnedKnowledge: extractPriorKnowledge(state.memory, state.status === 'arrived' ? (world.priorKnowledge?.calmMovesCompleted ?? 0) + 1 : (world.priorKnowledge?.calmMovesCompleted ?? 0)),
    stragglers: state.stragglers,
    arrived,
    abortReason: state.abort?.reason ?? '',
    abortKind: state.abort?.kind ?? '',
    standoffM: state.standoffM,
    corridor: state.corridor,
    state,
  }

  const timeline = recorder.formatTimeline()
  const report = buildWelfareReport(outcome, telemetry, timeline ? timeline.split('\n') : [])

  return { outcome, report, timeline }
}

/** Clearance from the mob to the nearest hazard right now, in metres. */
export function hazardClearanceM(state: SimState): number {
  const rings = state.world.hazards.map(hazard => hazard.ring)
  if (rings.length === 0)
    return Number.POSITIVE_INFINITY

  let nearest = Number.POSITIVE_INFINITY
  for (const animal of state.animals)
    nearest = Math.min(nearest, distanceToNearestRing(toVec(animal), rings))

  return Number((nearest * state.world.metresPerUnit).toFixed(1))
}

/** Progress along the corridor, 0..1, for the playground's readout. */
export function progress(state: SimState): number {
  const last = state.corridor.points.length - 1
  if (last <= 0)
    return 1

  const legs = state.memory.legIndex
  return clamp(legs / last, 0, 1)
}
