/**
 * The welfare envelope: how hard a drone is allowed to push a mob, how quietly
 * and slowly it must fly, and what counts as having pushed too hard.
 *
 * This module is the reason the capability is defensible. Under §3 TierSchG an
 * animal may not be driven beyond its capacity or caused avoidable distress,
 * and "the software was careful" is not an answer. So the limits are named,
 * tailored to species and physiological state, stored on the move at
 * authorisation, checked every tick, and reported afterwards whether or not
 * anything went wrong.
 *
 * Beyond basic standoff and mob speed, real low-stress stockmanship requires:
 *  - **Quiet slow kinematics**: capped approach/reposition/retreat speeds,
 *    gentle acceleration, and a received sound-pressure ceiling (dB(A)).
 *  - **Species and life-stage awareness**: ewes with lambs, full-udder dairy
 *    cows, heavily pregnant heifers, goats, and horses cannot share one set of
 *    numbers.
 *  - **Cumulative stress budgets**: leaky-bucket breach integration and an
 *    explicit cap on ease-off cycles so a controller cannot repeatedly spook
 *    and re-approach the same nervous mob for twenty minutes.
 *  - **Environmental welfare gates**: heat stress (THI), high wind, icy
 *    footing, and low-light checks before launch.
 */

import type { Ring, Vec } from './geometry'
import { clamp, distanceToNearestRing, groups, pointInRing } from './geometry'
import { HERDING_MAX_THI, HERDING_MAX_THI_DAIRY } from './thermal-welfare'

export type PressureProfile = 'calm' | 'standard' | 'shy'
export type LivestockSpecies = 'cattle' | 'sheep' | 'goats' | 'horses'
export type GroundCondition = 'dry' | 'wet' | 'muddy' | 'icy'

export interface VulnerabilityFlags {
  hasYoungAtFoot?: boolean
  heavilyPregnant?: boolean
  lactatingDairy?: boolean
  birthingActive?: boolean
  hasBreedingMale?: boolean
  droneHabituated?: boolean
}

export interface WeatherConditions {
  /** Ambient air temperature in Celsius. */
  temperatureC?: number
  /** Relative humidity, 0..100. */
  humidityPercent?: number
  /** Ambient wind speed in m/s. */
  windSpeedMs?: number
  /** Peak wind gust speed in m/s. */
  windGustMs?: number
  /** Ground traction state. */
  ground?: GroundCondition
  /** Local hour 0..23 for quiet-hours (`Nachtruhe`) and daylight checks. */
  localHour?: number
  /** True during twilight or darkness when stock depth perception degrades. */
  lowLight?: boolean
}

export interface EnvelopeContext extends VulnerabilityFlags {
  species?: LivestockSpecies | string | null
  observedFlightZoneM?: number
  weather?: WeatherConditions
}

export interface Envelope {
  /** Minimum slant range from aircraft to nearest animal, in metres. */
  minStandoffM: number
  /** Above this the mob is no longer calmly walking, in m/s. */
  maxMobSpeedMs: number
  /** Speed at which an individual counts as bolting, in m/s. */
  boltSpeedMs: number
  /** A drive longer than this is stopped, finished or not. */
  maxDriveMinutes: number
  /** How long the mob is left alone before it may be driven again. */
  restAfterMinutes: number
  /** Lowest working altitude AGL. Below it the mob reacts to the airframe. */
  minAltitudeM: number
  /** Highest climb ceiling AGL. Bounded by the Open category (<= 120 m). */
  maxAltitudeM: number
  /** Share of the mob that may show distress before the move stops, 0..1. */
  maxDistressRatio: number
  /** Maximum received A-weighted sound level at the nearest animal, dB(A). */
  maxReceivedSplDb: number
  /** Maximum closing speed toward livestock, m/s (prevents looming startle). */
  maxApproachSpeedMs: number
  /** Maximum lateral/orbiting speed around the mob, m/s. */
  maxRepositionSpeedMs: number
  /** Maximum retreat/withdrawal speed, m/s (smooth and quiet, never a sprint). */
  maxRetreatSpeedMs: number
  /** Maximum vertical climb rate, m/s (bounded so rotor RPM does not spike). */
  maxClimbRateMs: number
  /** Maximum vertical descent rate, m/s (avoids BVI slap through rotor wash). */
  maxDescentRateMs: number
  /** Maximum 3D acceleration, m/s^2 (keeps rotor pitch steady). */
  maxAccelMs2: number
  /** Maximum separate ease-off episodes allowed before stopping the move. */
  maxEaseOffs: number
  /** Maximum fraction of drive time spent agitated before stopping, 0..1. */
  maxAgitatedFraction: number
  /** Seconds of genuine calm required before descending or probing closer. */
  settleSeconds: number
  /** Seconds of high-altitude acclimation hold before applying drive pressure. */
  acclimateSeconds: number
  /** Maximum wind speed (m/s) under which automated driving is permitted. */
  maxWindMs: number
  /** Maximum Temperature-Humidity Index (THI) before heat-stress deferral. */
  maxThi: number
  /** Whether soft directional speaker cues are permitted for this profile. */
  allowSpeaker: boolean
  /** True when the species requires prior habituation before automated drives. */
  requireHabituation: boolean
}

export type BreachKind
  = | 'standoff'
    | 'speed'
    | 'duration'
    | 'split'
    | 'straggler'
    | 'exclusion'
    | 'distress'
    | 'acoustic'
    | 'stress_budget'
    | 'crush'
    | 'pair_split'
    | 'perception'
    | 'gate_closed'
    | 'battery_rth'

export interface Breach {
  kind: BreachKind
  /** One line, in the words the move log and the dashboard both use. */
  reason: string
}

/**
 * Defaults per profile.
 *
 * `shy` stands further off, flies slower and quieter, gives stock longer to
 * settle after an ease-off, and stops sooner rather than repeatedly harassing
 * nervous animals.
 */
export const ENVELOPES: Record<PressureProfile, Envelope> = {
  calm: {
    minStandoffM: 18,
    maxMobSpeedMs: 1.8,
    boltSpeedMs: 2.5,
    maxDriveMinutes: 25,
    restAfterMinutes: 90,
    minAltitudeM: 15,
    maxAltitudeM: 110,
    maxDistressRatio: 0.12,
    maxReceivedSplDb: 58,
    maxApproachSpeedMs: 2.4,
    maxRepositionSpeedMs: 3.0,
    maxRetreatSpeedMs: 3.5,
    maxClimbRateMs: 1.4,
    maxDescentRateMs: 0.45,
    maxAccelMs2: 0.75,
    maxEaseOffs: 7,
    maxAgitatedFraction: 0.35,
    settleSeconds: 18,
    acclimateSeconds: 6,
    maxWindMs: 10.5,
    maxThi: HERDING_MAX_THI.calm,
    allowSpeaker: true,
    requireHabituation: false,
  },
  standard: {
    minStandoffM: 25,
    maxMobSpeedMs: 1.6,
    boltSpeedMs: 2.4,
    maxDriveMinutes: 20,
    restAfterMinutes: 120,
    minAltitudeM: 20,
    maxAltitudeM: 110,
    maxDistressRatio: 0.08,
    maxReceivedSplDb: 53,
    maxApproachSpeedMs: 1.7,
    maxRepositionSpeedMs: 2.3,
    maxRetreatSpeedMs: 2.8,
    maxClimbRateMs: 1.1,
    maxDescentRateMs: 0.35,
    maxAccelMs2: 0.55,
    maxEaseOffs: 6,
    maxAgitatedFraction: 0.32,
    settleSeconds: 24,
    acclimateSeconds: 8,
    maxWindMs: 9.0,
    maxThi: HERDING_MAX_THI.standard,
    allowSpeaker: true,
    requireHabituation: false,
  },
  shy: {
    minStandoffM: 40,
    maxMobSpeedMs: 1.2,
    boltSpeedMs: 1.85,
    maxDriveMinutes: 12,
    restAfterMinutes: 180,
    minAltitudeM: 35,
    maxAltitudeM: 110,
    maxDistressRatio: 0.04,
    maxReceivedSplDb: 47,
    maxApproachSpeedMs: 1.1,
    maxRepositionSpeedMs: 1.6,
    maxRetreatSpeedMs: 2.2,
    maxClimbRateMs: 0.85,
    maxDescentRateMs: 0.25,
    maxAccelMs2: 0.40,
    maxEaseOffs: 5,
    maxAgitatedFraction: 0.30,
    settleSeconds: 32,
    acclimateSeconds: 10,
    maxWindMs: 7.5,
    maxThi: HERDING_MAX_THI.shy,
    allowSpeaker: false,
    requireHabituation: false,
  },
}

/**
 * Compute Temperature-Humidity Index (NRC / Thom formula for livestock).
 * THI >= 72 indicates mild heat stress in dairy cattle; >= 78 is moderate to severe.
 */
export function temperatureHumidityIndex(temperatureC: number, humidityPercent: number): number {
  const rh = clamp(humidityPercent, 0, 100)
  return Number((0.8 * temperatureC + (rh / 100) * (temperatureC - 14.4) + 46.4).toFixed(1))
}

/**
 * Resolve the welfare envelope for a pressure profile, optionally refined by
 * species, physiological vulnerability flags, observed flight zone, and
 * weather conditions.
 *
 * Called with only `profile` (no context), returns the exact canonical profile
 * object from `ENVELOPES`.
 */
export function envelopeFor(profile: string | null | undefined, context?: EnvelopeContext): Envelope {
  const base = ENVELOPES[(profile ?? 'standard') as PressureProfile] ?? ENVELOPES.standard
  if (!context)
    return base

  const env: Envelope = { ...base }
  const species = String(context.species ?? 'cattle').toLowerCase()

  // Species-specific ethological adjustments.
  if (species === 'sheep') {
    env.minStandoffM = Math.max(env.minStandoffM, Math.round(base.minStandoffM * 1.15))
    env.minAltitudeM = Math.min(env.maxAltitudeM - 15, Math.max(env.minAltitudeM, Math.round(base.minAltitudeM * 1.15)))
    env.maxReceivedSplDb = Math.min(env.maxReceivedSplDb, base.maxReceivedSplDb - 2)
    env.maxApproachSpeedMs = Number((env.maxApproachSpeedMs * 0.9).toFixed(2))
    env.maxDistressRatio = Number(Math.min(env.maxDistressRatio, base.maxDistressRatio * 0.85).toFixed(3))
  }
  else if (species === 'goats') {
    // Goats split easily under lateral surges and climb fences if cornered.
    env.maxRepositionSpeedMs = Number((env.maxRepositionSpeedMs * 0.85).toFixed(2))
    env.maxApproachSpeedMs = Number((env.maxApproachSpeedMs * 0.85).toFixed(2))
    env.settleSeconds = Math.round(env.settleSeconds * 1.15)
  }
  else if (species === 'horses') {
    // Horses have extreme flight reactivity and high fence-collision injury risk.
    env.minStandoffM = Math.max(env.minStandoffM, 60)
    env.minAltitudeM = Math.min(env.maxAltitudeM - 15, Math.max(env.minAltitudeM, 45))
    env.maxMobSpeedMs = Math.min(env.maxMobSpeedMs, 1.3)
    env.boltSpeedMs = Math.min(env.boltSpeedMs, 2.0)
    env.maxApproachSpeedMs = Math.min(env.maxApproachSpeedMs, 0.8)
    env.maxRepositionSpeedMs = Math.min(env.maxRepositionSpeedMs, 1.2)
    env.maxClimbRateMs = Math.min(env.maxClimbRateMs, 0.7)
    env.maxReceivedSplDb = Math.min(env.maxReceivedSplDb, 44)
    env.maxDistressRatio = Math.min(env.maxDistressRatio, 0.03)
    env.maxEaseOffs = Math.min(env.maxEaseOffs, 2)
    env.allowSpeaker = false
    env.requireHabituation = true
    env.restAfterMinutes = Math.max(env.restAfterMinutes, 240)
  }

  // Structured physiological vulnerability flags.
  if (context.hasYoungAtFoot) {
    env.minStandoffM = Math.max(env.minStandoffM, 40)
    env.minAltitudeM = Math.min(env.maxAltitudeM - 15, Math.max(env.minAltitudeM, 35))
    env.maxMobSpeedMs = Math.min(env.maxMobSpeedMs, 1.05)
    env.boltSpeedMs = Math.min(env.boltSpeedMs, 1.65)
    env.maxDriveMinutes = Math.min(env.maxDriveMinutes, 12)
    env.restAfterMinutes = Math.max(env.restAfterMinutes, 180)
    env.maxDistressRatio = Math.min(env.maxDistressRatio, 0.04)
    env.maxReceivedSplDb = Math.min(env.maxReceivedSplDb, 46)
    env.maxApproachSpeedMs = Math.min(env.maxApproachSpeedMs, 1.0)
    env.allowSpeaker = false
  }

  if (context.heavilyPregnant) {
    env.maxMobSpeedMs = Math.min(env.maxMobSpeedMs, 1.15)
    env.boltSpeedMs = Math.min(env.boltSpeedMs, 1.8)
    env.maxDriveMinutes = Math.min(env.maxDriveMinutes, 14)
    env.restAfterMinutes = Math.max(env.restAfterMinutes, 180)
    env.minStandoffM = Math.max(env.minStandoffM, Math.round(base.minStandoffM * 1.2))
  }

  if (context.lactatingDairy) {
    // Full-udder dairy cows must walk unhurriedly to avoid udder/hoof trauma.
    env.maxMobSpeedMs = Math.min(env.maxMobSpeedMs, 1.05)
    env.boltSpeedMs = Math.min(env.boltSpeedMs, 1.7)
    env.maxApproachSpeedMs = Math.min(env.maxApproachSpeedMs, 1.2)
    env.maxThi = Math.min(env.maxThi, HERDING_MAX_THI_DAIRY)
  }

  if (context.hasBreedingMale) {
    // Breeding bulls/rams stand their ground or challenge low/loud aircraft.
    env.minStandoffM = Math.max(env.minStandoffM, Math.round(base.minStandoffM * 1.35))
    env.minAltitudeM = Math.min(env.maxAltitudeM - 15, Math.max(env.minAltitudeM, Math.round(base.minAltitudeM * 1.25)))
    env.maxApproachSpeedMs = Math.min(env.maxApproachSpeedMs, 1.1)
    env.allowSpeaker = false
  }

  // Empirical flight-zone calibration from prior moves (never loosens below base).
  if (context.observedFlightZoneM && Number.isFinite(context.observedFlightZoneM) && context.observedFlightZoneM > 0) {
    const calibratedStandoff = Math.round(context.observedFlightZoneM * 0.45)
    env.minStandoffM = Math.max(env.minStandoffM, Math.min(calibratedStandoff, 75))
  }

  // Weather traction & heat adjustments.
  if (context.weather) {
    const w = context.weather
    if (w.ground === 'wet' || w.ground === 'muddy')
      env.maxMobSpeedMs = Number((env.maxMobSpeedMs * 0.85).toFixed(2))
    if (w.temperatureC != null && w.humidityPercent != null) {
      const thi = temperatureHumidityIndex(w.temperatureC, w.humidityPercent)
      if (thi >= env.maxThi - 4) {
        env.maxMobSpeedMs = Number((env.maxMobSpeedMs * 0.85).toFixed(2))
        env.maxDriveMinutes = Math.max(8, Math.round(env.maxDriveMinutes * 0.75))
      }
    }
  }

  // Open-category regulatory ceiling is inviolable.
  env.maxAltitudeM = Math.min(env.maxAltitudeM, 120)
  env.minAltitudeM = Math.min(env.minAltitudeM, env.maxAltitudeM - 10)

  return env
}

export interface PreflightWelfareResult {
  ok: boolean
  blockReasons: string[]
  warnings: string[]
  thi?: number
}

/**
 * Pre-flight welfare gate checked before authorising or dispatching a move.
 * Blocks moves in dangerous heat stress, high wind, icy footing, low light, or
 * unhabituated horses.
 */
export function assessPreflightWelfare(
  envelope: Envelope,
  context: EnvelopeContext = {},
  options: { requireReadings?: boolean, light?: 'block' | 'warn' | 'ignore' } = {},
): PreflightWelfareResult {
  const blockReasons: string[] = []
  const warnings: string[] = []
  const weather = context.weather

  if (context.birthingActive) {
    blockReasons.push(
      'Active calving or lambing is flagged on this mob. Automated drone drives are blocked so newborns hidden in grass are not disturbed or separated.',
    )
  }

  if (envelope.requireHabituation && !context.droneHabituated) {
    blockReasons.push(
      'This species requires recorded calm habituation flights before automated herding is permitted.',
    )
  }

  if (context.hasBreedingMale)
    warnings.push('Breeding male present: standoff widened, speaker muted, and defensive-approach caution active.')

  let thi: number | undefined
  // Heat and wind are checked against readings, never assumed: a drive with
  // no temperature, humidity or wind reading does not fly. Only a proposal,
  // which nothing flies until the farmer authorises it against the weather
  // then, may be drawn up without them (`requireReadings: false`); readings
  // it does have still block it.
  const readingsMissing = !weather || weather.temperatureC == null || weather.humidityPercent == null || weather.windSpeedMs == null
  if (readingsMissing && options.requireReadings !== false) {
    blockReasons.push(
      'Current temperature, humidity and wind are needed before a drive: enter them, or place the block on the map so the forecast can be read.',
    )
  }
  if (weather) {
    const nonFiniteWeather = (weather.temperatureC != null && !Number.isFinite(weather.temperatureC))
      || (weather.humidityPercent != null && !Number.isFinite(weather.humidityPercent))
      || (weather.windSpeedMs != null && !Number.isFinite(weather.windSpeedMs))
      || (weather.windGustMs != null && !Number.isFinite(weather.windGustMs))
      || (weather.localHour != null && !(Number.isInteger(weather.localHour) && weather.localHour >= 0 && weather.localHour < 24))
    if (nonFiniteWeather) {
      blockReasons.push('Non-finite weather telemetry received: automated livestock herding blocked fail-closed.')
    }
    // A typing slip or a broken sensor: a heat index worked out from 6 % for 60 % would call a hot day mild.
    const outside = (value: number | undefined, min: number, max: number) => value != null && Number.isFinite(value) && (value < min || value > max)
    if (outside(weather.temperatureC, -40, 55) || outside(weather.humidityPercent, 0, 100) || outside(weather.windSpeedMs, 0, 75) || outside(weather.windGustMs, 0, 100)) {
      blockReasons.push('A weather reading is outside what is possible: check the temperature (-40 to 55 °C), humidity (0 to 100 %) and wind (0 m/s and up).')
    }
    if (weather.temperatureC != null && weather.humidityPercent != null && Number.isFinite(weather.temperatureC) && Number.isFinite(weather.humidityPercent)) {
      thi = temperatureHumidityIndex(weather.temperatureC, weather.humidityPercent)
      if (thi > envelope.maxThi) {
        blockReasons.push(
          `Heat stress risk: Temperature-Humidity Index is ${thi} (limit ${envelope.maxThi} for this mob). Defer until cooler hours.`,
        )
      }
      else if (thi >= envelope.maxThi - 4) {
        warnings.push(`Elevated heat load (THI ${thi}): walk speed and drive duration tightened.`)
      }
    }

    if (weather.windSpeedMs != null && weather.windGustMs == null)
      warnings.push('Gusts are unknown: only the steady wind was checked. Look at the sky before launch.')
    const peakWind = Math.max(weather.windSpeedMs ?? 0, weather.windGustMs ?? 0)
    if (peakWind > envelope.maxWindMs) {
      blockReasons.push(
        `Wind ${peakWind.toFixed(1)} m/s exceeds the ${envelope.maxWindMs} m/s quiet-flight ceiling for this mob.`,
      )
    }
    else if (peakWind > envelope.maxWindMs * 0.75) {
      warnings.push(`Gusty wind (${peakWind.toFixed(1)} m/s): upwind standoff will be widened to offset rotor noise.`)
    }

    if (weather.ground !== undefined && !['dry', 'wet', 'muddy', 'icy'].includes(weather.ground))
      blockReasons.push(`Unrecognized ground footing "${String(weather.ground)}": automated herding blocked fail-closed.`)
    else if (weather.ground === 'icy')
      blockReasons.push('Icy ground: driving livestock on ice carries severe fall and leg-injury risk.')
    else if (weather.ground === 'muddy')
      warnings.push('Muddy footing: walk speed cap tightened by 15 per cent.')

    if (weather.lowLight && options.light !== 'ignore') {
      if (options.light === 'warn')
        warnings.push('It is dark at this block. Livestock judge depth and fences badly now: light the way and keep people at the gate.')
      else
        blockReasons.push('Low light or dusk: livestock depth perception degrades and fence collision risk rises sharply.')
    }

    if (weather.localHour != null && (weather.localHour >= 22 || weather.localHour < 6))
      warnings.push('Night quiet hours (Nachtruhe): directional speaker cues are automatically muted.')
  }

  return {
    ok: blockReasons.length === 0,
    blockReasons,
    warnings,
    thi,
  }
}

/**
 * How long a limit may be held before it counts as a breach. In seconds, so a
 * controller that ticks faster than once a second enforces the same time.
 */
export const GRACE_SECONDS = 12

const LONGER_GRACE_SECONDS: Partial<Record<BreachKind, number>> = {
  distress: 60,
  split: 25,
  acoustic: 15,
  crush: 8,
  pair_split: 18,
  perception: 10,
}

function graceSecondsFor(kind: BreachKind): number {
  return LONGER_GRACE_SECONDS[kind] ?? GRACE_SECONDS
}

/**
 * How far apart two animals have to be before they are not in company, as a
 * multiple of the standoff distance.
 */
const SPLIT_REACH_MULTIPLE = 2.5

/** Share of the mob the main body has to keep before it counts as split. */
const SPLIT_MAIN_BODY = 0.7

export interface EnvelopeReading {
  /** Slant range in metres from the aircraft to the nearest animal. */
  closestApproachM: number
  /** Share of the mob showing distress, from `assessDistress`. */
  distressRatio: number
  /** Mob speed in metres per second, averaged across the animals. */
  mobSpeedMs: number
  /** Optional 90th-percentile animal speed in m/s (catches fast subgroups). */
  p90SpeedMs?: number
  /** How long the mob has been under pressure, in minutes. */
  driveMinutes: number
  /** Where the animals are, in normalised field space. */
  animals: Vec[]
  /** Ground the mob must not be pushed onto. */
  exclusions: Ring[]
  metresPerUnit: number
  /** Control loop period in seconds (defaults to 1 s for backward compatibility). */
  tickSeconds?: number
  /** Estimated A-weighted received SPL at the nearest animal, dB(A). */
  receivedSplDb?: number
  /** Separate ease-off episodes triggered so far this move. */
  easeOffs?: number
  /** Cumulative fraction of the drive spent agitated, 0..1. */
  agitatedFraction?: number
  /** Number of animals compressed tighter than safe personal space (pile-up). */
  crushCount?: number
  /** True when a juvenile (lamb/calf) is separated from adults during a drive. */
  juvenileSeparated?: boolean
  /** Fraction of expected head suddenly missing from tracker view, 0..1. */
  missingHeadRatio?: number
  /**
   * True while the aircraft is still completing its initial gather of a herd
   * that started naturally dispersed across the origin grazing paddock.
   */
  suppressSplitDuringInitialGather?: boolean
  /** Optional precomputed split clusters at `minStandoffM * SPLIT_REACH_MULTIPLE` reach. */
  precomputedSplitBunches?: Vec[][]
}

/**
 * Per-kind consecutive timers (in seconds) plus leaky-bucket cumulative debt
 * so chronic on-off harassment cannot evade breach detection by pausing for a
 * single calm tick.
 */
export type BreachMemory = Partial<Record<BreachKind, number>> & {
  /** Leaky-bucket cumulative distress seconds across the move. */
  distressDebt?: number
  /** Leaky-bucket cumulative speed-breach seconds across the move. */
  speedDebt?: number
  /** Leaky-bucket cumulative standoff-breach seconds across the move. */
  standoffDebt?: number
}

/**
 * Check one tick against the envelope. Returns the breach that has been held
 * long enough to stop the move, or null.
 *
 * Order matters: an animal on a road is checked first, followed by pile-up /
 * standoff / acoustic / distress / speed / stress budget / duration / split.
 */
export function assess(
  reading: EnvelopeReading,
  envelope: Envelope,
  memory: BreachMemory,
): Breach | null {
  if (
    !Number.isFinite(reading.closestApproachM)
    || !Number.isFinite(reading.distressRatio)
    || !Number.isFinite(reading.mobSpeedMs)
    || !Number.isFinite(reading.driveMinutes)
    || !Number.isFinite(reading.metresPerUnit)
    || reading.metresPerUnit <= 0
    || (reading.tickSeconds != null && (!Number.isFinite(reading.tickSeconds) || reading.tickSeconds <= 0))
    || (reading.missingHeadRatio != null && !Number.isFinite(reading.missingHeadRatio))
    || (reading.crushCount != null && !Number.isFinite(reading.crushCount))
    || (reading.receivedSplDb != null && !Number.isFinite(reading.receivedSplDb))
    || (reading.p90SpeedMs != null && !Number.isFinite(reading.p90SpeedMs))
    || (reading.easeOffs != null && !Number.isFinite(reading.easeOffs))
    || (reading.agitatedFraction != null && !Number.isFinite(reading.agitatedFraction))
  ) {
    return {
      kind: 'perception',
      reason: 'Non-finite tracker, acoustic, or aircraft telemetry received; stopping move fail-closed.',
    }
  }
  const dt = reading.tickSeconds && reading.tickSeconds > 0 ? reading.tickSeconds : 1

  const held = (kind: BreachKind, breached: boolean): boolean => {
    memory[kind] = breached ? (memory[kind] ?? 0) + dt : 0
    return (memory[kind] ?? 0) > graceSecondsFor(kind)
  }

  // 1. An animal inside a hazard has zero grace.
  const inHazard = reading.animals.some(animal =>
    reading.exclusions.some(ring => pointInRing(animal, ring)))

  if (inHazard) {
    memory.exclusion = GRACE_SECONDS + dt
    return {
      kind: 'exclusion',
      reason: 'An animal reached ground the move was told to keep it off.',
    }
  }
  memory.exclusion = 0

  // 2. Perception loss: never keep driving animals the tracker cannot see.
  if (reading.missingHeadRatio != null && held('perception', reading.missingHeadRatio > 0.25)) {
    return {
      kind: 'perception',
      reason: `Over ${Math.round(reading.missingHeadRatio * 100)} per cent of the mob dropped from tracker view; stopping rather than driving blind.`,
    }
  }

  // 3. Pile-up / crushing risk at a narrow gate or fence corner.
  const crushShare = reading.animals.length > 0 ? (reading.crushCount ?? 0) / reading.animals.length : 0
  if (reading.crushCount != null && held('crush', reading.crushCount >= 4 && crushShare >= 0.12)) {
    return {
      kind: 'crush',
      reason: `${reading.crushCount} animals compressed tightly together with pile-up risk; stopping immediately.`,
    }
  }

  // 4. Standoff (consecutive + leaky bucket).
  const standoffBreached = reading.closestApproachM < envelope.minStandoffM
  memory.standoffDebt = Math.max(0, (memory.standoffDebt ?? 0) + (standoffBreached ? dt : -0.25 * dt))
  if (held('standoff', standoffBreached) || memory.standoffDebt > graceSecondsFor('standoff') * 1.8) {
    return {
      kind: 'standoff',
      reason: `The aircraft was inside the ${envelope.minStandoffM} m standoff for longer than a moment.`,
    }
  }

  // 5. Acoustic ceiling at the nearest animal.
  if (reading.receivedSplDb != null && held('acoustic', reading.receivedSplDb > envelope.maxReceivedSplDb)) {
    return {
      kind: 'acoustic',
      reason: `Received sound reached ${reading.receivedSplDb.toFixed(0)} dB(A), above the ${envelope.maxReceivedSplDb} dB(A) quiet limit for this mob.`,
    }
  }

  // 6. Mother-offspring pair separation.
  if (reading.juvenileSeparated != null && held('pair_split', reading.juvenileSeparated)) {
    return {
      kind: 'pair_split',
      reason: 'Young at foot separated from the adults during the move; stopping so pairs can reunite.',
    }
  }

  // 7. Distress (consecutive + leaky bucket so on-off spooking cannot reset the fuse).
  const distressBreached = reading.distressRatio > envelope.maxDistressRatio
  memory.distressDebt = Math.max(0, (memory.distressDebt ?? 0) + (distressBreached ? dt : -0.25 * dt))
  if (held('distress', distressBreached) || memory.distressDebt > graceSecondsFor('distress') * 1.5) {
    const share = Math.round(reading.distressRatio * 100)
    return {
      kind: 'distress',
      reason: `${share} per cent of the mob stayed agitated, above the ${Math.round(envelope.maxDistressRatio * 100)} per cent this mob is worked to.`,
    }
  }

  // 8. Speed (mob average above walk limit, or fast 90th-percentile subgroup outright bolting).
  const subgroupBolting = reading.p90SpeedMs != null && reading.p90SpeedMs > envelope.boltSpeedMs * 1.15
  const speedBreached = reading.mobSpeedMs > envelope.maxMobSpeedMs || subgroupBolting
  memory.speedDebt = Math.max(0, (memory.speedDebt ?? 0) + (speedBreached ? dt : -0.25 * dt))
  if (held('speed', speedBreached) || memory.speedDebt > graceSecondsFor('speed') * 2.0) {
    return {
      kind: 'speed',
      reason: `The mob held above ${envelope.maxMobSpeedMs} m/s, which is no longer a walk.`,
    }
  }

  // 9. Cumulative stress budget: stop rather than repeatedly spooking a frightened mob.
  if (reading.easeOffs != null && reading.easeOffs > envelope.maxEaseOffs) {
    return {
      kind: 'stress_budget',
      reason: `The aircraft had to ease off ${reading.easeOffs} times (limit ${envelope.maxEaseOffs}); this mob is too unsettled to drive today.`,
    }
  }

  if (
    reading.agitatedFraction != null
    && reading.driveMinutes >= 2.5
    && reading.agitatedFraction > envelope.maxAgitatedFraction
  ) {
    return {
      kind: 'stress_budget',
      reason: `The mob spent ${Math.round(reading.agitatedFraction * 100)} per cent of the move agitated; stopping rather than forcing it.`,
    }
  }

  // 10. Drive duration.
  if (reading.driveMinutes >= envelope.maxDriveMinutes) {
    return {
      kind: 'duration',
      reason: `The drive reached ${envelope.maxDriveMinutes} minutes without finishing.`,
    }
  }

  // 11. Split detection.
  if (reading.suppressSplitDuringInitialGather) {
    memory.split = 0
  }
  else {
    const bunches = reading.precomputedSplitBunches
      ?? groups(reading.animals, (envelope.minStandoffM * SPLIT_REACH_MULTIPLE) / reading.metresPerUnit)
    const mainBody = bunches.reduce((largest, bunch) => Math.max(largest, bunch.length), 0)
    const together = reading.animals.length === 0 ? 1 : mainBody / reading.animals.length

    if (held('split', together < SPLIT_MAIN_BODY)) {
      const adrift = reading.animals.length - mainBody
      return {
        kind: 'split',
        reason: `The mob came apart: ${adrift} of ${reading.animals.length} were away from the main body and did not rejoin.`,
      }
    }
  }

  return null
}

/** Clearance in metres from the nearest animal to the nearest hazard. */
export function hazardClearanceM(reading: EnvelopeReading): number {
  if (reading.exclusions.length === 0)
    return Number.POSITIVE_INFINITY

  let nearest = Number.POSITIVE_INFINITY
  for (const animal of reading.animals)
    nearest = Math.min(nearest, distanceToNearestRing(animal, reading.exclusions))

  return nearest * reading.metresPerUnit
}
