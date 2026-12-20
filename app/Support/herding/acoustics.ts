/**
 * Multirotor aeroacoustics, species-weighted livestock audiograms, and
 * distance-compensated directional speaker control.
 *
 * Beyond human dB(A) weighting:
 *  - **Species hearing sensitivity**: cattle (8 kHz peak, up to 35 kHz),
 *    sheep (7 to 10 kHz peak, up to 40 kHz), and horses (1 to 16 kHz peak)
 *    hear high-frequency ESC/rotor harmonics far more acutely than humans.
 *  - **Tonal throttle-jerk penalty**: abrupt changes in acceleration (`jerk`)
 *    create sharp pitch chirps that startle stock even at modest steady SPL.
 *  - **Ground surface & ambient masking**: lush grass absorbs ~2 dB more
 *    high-frequency reflection than concrete/yards; wind rustle raises the
 *    ambient noise floor slightly.
 *  - **Distance-compensated speaker gain**: calculates exact 1 m speaker
 *    drive so the received voice/whistle cue arrives consistently at a gentle
 *    42 to 45 dB(A) regardless of slant range, strictly below the noise cap.
 *  - **Multi-drone acoustic summing**: sums energetic SPL across multiple
 *    cooperative aircraft so two drones never double-blast the herd.
 */

import type { LivestockSpecies } from './envelope'
import type { Vec } from './geometry'
import { clamp, dot, length, normalise, sub } from './geometry'
import * as dmath from './detmath'

export type GroundSurface = 'grass' | 'soil' | 'concrete'

export interface AirframeAcoustics {
  /** Reference A-weighted hover SPL at 1 m in calm air, dB(A). */
  hoverSpl1mDb: number
  /** Extra dB(A) sensitivity to vertical climb power. */
  climbGainDb: number
  /** Extra dB(A) sensitivity to thrust transients (acceleration). */
  accelGainDb: number
  /** Extra dB(A) slap from straight-down descent through rotor wash (BVI). */
  bviMaxDb: number
  /** Extra perceptual dB penalty for sharp throttle jerk (tonal pitch chirp). */
  jerkGainDb?: number
}

/** Quiet class-B agricultural multirotor fitted with low-noise propellers. */
export const DEFAULT_AIRFRAME_ACOUSTICS: AirframeAcoustics = {
  hoverSpl1mDb: 74,
  climbGainDb: 6.5,
  accelGainDb: 3.8,
  bviMaxDb: 4.2,
  jerkGainDb: 2.2,
}

export interface AcousticState {
  /** Horizontal ground velocity in m/s. */
  horizontalVelMs: Vec
  /** Vertical velocity in m/s (+up, -down). */
  verticalVelMs: number
  /** Magnitude of 3D acceleration in m/s^2. */
  accelMs2: number
  /** Optional 3D jerk magnitude (rate of change of acceleration, m/s^3). */
  jerkMs3?: number
  /** Ambient wind velocity in m/s (direction the wind blows TOWARD). */
  windMs?: Vec
  /** Optional directional speaker output at 1 m, dB(A). Zero when muted. */
  speakerSpl1mDb?: number
  /** Ground surface beneath the mob (defaults to pasture grass). */
  surface?: GroundSurface
}

/**
 * Perceptual high-frequency rotor sensitivity offset by species, in dB.
 * Reflects heightened 4 to 16 kHz auditory sensitivity relative to human dB(A).
 */
export const SPECIES_AUDIOMETRIC_OFFSET_DB: Record<LivestockSpecies, number> = {
  cattle: 1.5,
  goats: 2.0,
  sheep: 3.0,
  horses: 4.0,
}

/**
 * Source SPL at 1 m from the aircraft, accounting for climb thrust, BVI slap
 * on vertical descent, acceleration transients, tonal jerk, and airspeed drag.
 */
export function sourceRotorSplDb(
  state: AcousticState,
  airframe: AirframeAcoustics = DEFAULT_AIRFRAME_ACOUSTICS,
): number {
  const wind = state.windMs ?? { x: 0, y: 0 }
  const airVel = sub(state.horizontalVelMs, wind)
  const airspeedMs = length(airVel)

  const climbPenalty = state.verticalVelMs > 0
    ? airframe.climbGainDb * dmath.log(1 + state.verticalVelMs / 0.85)
    : 0

  const descentRate = Math.max(0, -state.verticalVelMs)
  const cleanAirMask = clamp(1 - airspeedMs / 0.85, 0, 1)
  const bviPenalty = descentRate > 0.1
    ? airframe.bviMaxDb * clamp((descentRate - 0.1) / 1.0, 0, 1) * cleanAirMask
    : 0

  const accelPenalty = airframe.accelGainDb * clamp(state.accelMs2 / 1.2, 0, 2.2)
  const jerkPenalty = state.jerkMs3 && state.jerkMs3 > 0.3
    ? (airframe.jerkGainDb ?? 2.2) * clamp((state.jerkMs3 - 0.3) / 2.0, 0, 1.8)
    : 0
  const speedPenalty = 0.065 * Math.min(airspeedMs * airspeedMs, 144)

  return airframe.hoverSpl1mDb + climbPenalty + bviPenalty + accelPenalty + jerkPenalty + speedPenalty
}

export function receivedSplFromSourceDb(
  drone: Vec,
  altitudeM: number,
  animal: Vec,
  metresPerUnit: number,
  rotorSource: number,
  windMs?: Vec,
  surface?: GroundSurface,
  speakerSpl1mDb = 0,
): number {
  const dx = animal.x - drone.x
  const dy = animal.y - drone.y
  const groundUnits = Math.sqrt(dx * dx + dy * dy)
  const groundM = groundUnits * metresPerUnit
  const slantM = Math.max(dmath.hypot(groundM, altitudeM), 1)

  const spreadingLoss = 20 * dmath.log10(slantM) + 0.012 * slantM
  const surfaceOffsetDb = surface === 'concrete' ? 2.0 : surface === 'soil' ? 0.5 : 0

  let windPropagationDb = 0
  if (windMs && groundM > 1e-4 && groundUnits > 1e-9) {
    const inv = 1 / groundUnits
    const windTowardAnimalMs = windMs.x * dx * inv + windMs.y * dy * inv
    windPropagationDb = clamp(windTowardAnimalMs * 0.75, -3.5, 5.5)
  }

  const rotorRx = rotorSource - spreadingLoss + windPropagationDb + surfaceOffsetDb

  if (speakerSpl1mDb <= 0)
    return rotorRx > 20 ? rotorRx : 20

  const speakerRx = speakerSpl1mDb - spreadingLoss + windPropagationDb * 0.8 + surfaceOffsetDb * 0.5
  const combined = 10 * dmath.log10(dmath.pow(10, rotorRx / 10) + dmath.pow(10, speakerRx / 10))
  return combined > 20 ? combined : 20
}

/**
 * Estimated received A-weighted sound pressure level (dB(A)) at an animal.
 */
export function receivedSplDb(
  drone: Vec,
  altitudeM: number,
  animal: Vec,
  metresPerUnit: number,
  state: AcousticState,
  airframe: AirframeAcoustics = DEFAULT_AIRFRAME_ACOUSTICS,
): number {
  const rotorSource = sourceRotorSplDb(state, airframe)
  return receivedSplFromSourceDb(
    drone,
    altitudeM,
    animal,
    metresPerUnit,
    rotorSource,
    state.windMs,
    state.surface,
    state.speakerSpl1mDb ?? 0,
  )
}

/** Zero-allocation energetic decibel sum of two simultaneous acoustic sources. */
export function combineTwoSplDb(aDb: number, bDb: number): number {
  const sum = 10 * dmath.log10(dmath.pow(10, aDb / 10) + dmath.pow(10, bDb / 10))
  return Number((sum > 20 ? sum : 20).toFixed(1))
}

/**
 * 3D multirotor elevation directivity adjustment (dB).
 *
 * Multirotor downwash and blade-vortex harmonics radiate ~2.5 to 4 dB louder
 * directly underneath the rotor disk (steep elevation > 60 deg) than along a
 * shallow rear-quarter stockdog slant (25 to 45 deg).
 */
export function directivityAdjustmentDb(groundDistM: number, altitudeM: number): number {
  const safeGround = Math.max(groundDistM, 0.5)
  const safeAlt = Math.max(altitudeM, 0)
  const elevDeg = (dmath.atan2(safeAlt, safeGround) * 180) / Math.PI
  if (elevDeg <= 55)
    return 0
  return Number(clamp(((elevDeg - 55) / 35) * 3.5, 0, 3.5).toFixed(2))
}

/**
 * Acoustic Doppler pitch shift ratio for an aircraft closing at `closingSpeedMs`
 * (+ toward animal, - retreating away). Approaching rotors shift higher in pitch,
 * toward livestock peak auditory sensitivity (4 to 10 kHz).
 */
export function dopplerPitchFactor(closingSpeedMs: number): number {
  const speedOfSoundMs = 343
  const bounded = clamp(closingSpeedMs, -15, 15)
  return Number((speedOfSoundMs / (speedOfSoundMs - bounded)).toFixed(4))
}

/**
 * Livestock-weighted perceived loudness (dB(Livestock)) adjusting for species
 * high-frequency sensitivity and ambient wind-rustle masking.
 */
export function livestockPerceivedSplDb(
  receivedDbA: number,
  species: LivestockSpecies = 'cattle',
  windSpeedMs = 0,
): number {
  const speciesGain = SPECIES_AUDIOMETRIC_OFFSET_DB[species] ?? 1.5
  // Gentle breeze through pasture grass raises ambient masking floor slightly.
  const ambientMask = clamp((windSpeedMs - 2.0) * 0.35, 0, 2.5)
  return Number((receivedDbA + speciesGain - ambientMask).toFixed(1))
}

/** Energetic decibel sum of multiple simultaneous acoustic sources (e.g. two drones). */
export function combineSplDb(levelsDb: number[]): number {
  if (levelsDb.length === 0)
    return 20
  let linear = 0
  for (const db of levelsDb)
    linear += dmath.pow(10, db / 10)
  return Number((10 * dmath.log10(Math.max(linear, 1e-6))).toFixed(1))
}

/**
 * Compute the exact 1 m directional speaker level needed so the cue arrives at
 * a gentle `targetReceivedDb` (e.g. 43 dB(A)) at `slantM`, never pushing the
 * combined rotor+speaker level above `maxReceivedSplDb - 2 dB`.
 */
export function distanceCompensatedSpeakerSplDb(
  slantM: number,
  currentRotorRxDb: number,
  maxReceivedSplDb: number,
  targetReceivedDb = 43,
  propagationOffsetDb = 0,
): number {
  const safeSlant = Math.max(slantM, 1)
  const safeCeiling = maxReceivedSplDb - 2.0
  if (currentRotorRxDb >= safeCeiling - 1.5)
    return 0

  // Maximum speaker contribution that keeps energetic sum <= safeCeiling.
  const maxSpeakerLinear = Math.max(0, dmath.pow(10, safeCeiling / 10) - dmath.pow(10, currentRotorRxDb / 10))
  if (maxSpeakerLinear <= 0)
    return 0

  const maxSpeakerRxDb = 10 * dmath.log10(maxSpeakerLinear)
  const desiredRxDb = Math.min(targetReceivedDb, maxSpeakerRxDb)
  const spreadingLoss = 20 * dmath.log10(safeSlant) + 0.012 * safeSlant
  const safeProp = Number.isFinite(propagationOffsetDb) ? propagationOffsetDb : 0
  const required1mDb = desiredRxDb + spreadingLoss - safeProp
  // Mute (0) rather than clamping upward to 62 dB(A) whenever required speaker drive falls below hardware minimum.
  if (required1mDb < 62)
    return 0
  return Number(Math.min(92, required1mDb).toFixed(1))
}

/**
 * Maximum vertical climb rate (m/s) that keeps received SPL at the nearest
 * animal below `maxSplDb`.
 */
export function maxQuietClimbRateMs(
  slantM: number,
  horizontalVelMs: Vec,
  accelMs2: number,
  maxSplDb: number,
  ceilingClimbMs: number,
  windTowardAnimalMs = 0,
  airframe: AirframeAcoustics = DEFAULT_AIRFRAME_ACOUSTICS,
  minClimbMs = 0.12,
  windMs?: Vec,
): number {
  const safeSlant = Math.max(slantM, 1)
  const spreadingLoss = 20 * dmath.log10(safeSlant) + 0.012 * safeSlant
  const windProp = clamp(windTowardAnimalMs * 0.75, -3.5, 5.5)
  const hoverRx = sourceRotorSplDb(
    { horizontalVelMs, verticalVelMs: 0, accelMs2, windMs },
    airframe,
  ) - spreadingLoss + windProp

  const floorClimb = Math.min(ceilingClimbMs, Math.max(0.05, minClimbMs))
  const headroomDb = maxSplDb - hoverRx
  if (headroomDb <= 0.4)
    return floorClimb

  const allowedVz = 0.85 * (dmath.exp(headroomDb / airframe.climbGainDb) - 1)
  return clamp(allowedVz, floorClimb, ceilingClimbMs)
}

/**
 * Extra standoff metres needed when upwind of the mob so downwind sound
 * propagation does not push effective acoustic pressure into the flight zone.
 */
export function windAcousticStandoffBonusM(drone: Vec, mob: Vec, windMs?: Vec): number {
  if (!windMs)
    return 0

  const dirToMob = normalise(sub(mob, drone))
  if (dirToMob.x === 0 && dirToMob.y === 0)
    return 0

  const windTowardMob = dot(windMs, dirToMob)
  if (windTowardMob <= 1.0)
    return 0

  return clamp((windTowardMob - 1.0) * 2.1, 0, 22)
}

/**
 * Atmospheric boundary-layer wind shear (power law, alpha = 0.18 over open
 * pasture). Wind measured at 10 m AGL increases ~35 to 50% by 80 to 100 m AGL.
 */
export function windAtAltitudeMs(wind10mMs: Vec | undefined, altitudeM: number): Vec {
  if (!wind10mMs)
    return { x: 0, y: 0 }
  const factor = dmath.pow(Math.max(altitudeM, 3) / 10, 0.18)
  return {
    x: wind10mMs.x * factor,
    y: wind10mMs.y * factor,
  }
}

/**
 * Maximum safe climb altitude AGL before upper-level wind shear exceeds the
 * quiet airframe wind envelope (`maxWindMs`).
 */
export function maxShearSafeAltitudeM(
  wind10mMs: Vec | undefined,
  maxWindMs: number,
  maxAltitudeM: number,
  minAltitudeM: number,
): number {
  if (!wind10mMs)
    return maxAltitudeM
  const baseSpeed = length(wind10mMs)
  if (baseSpeed <= 0.5)
    return maxAltitudeM
  if (baseSpeed >= maxWindMs)
    return minAltitudeM

  // Solve baseSpeed * (z / 10)^0.18 = maxWindMs -> z = 10 * (maxWindMs / baseSpeed)^(1 / 0.18).
  const limitZ = 10 * dmath.pow(maxWindMs / baseSpeed, 1 / 0.18)
  return Number(clamp(limitZ, minAltitudeM, maxAltitudeM).toFixed(1))
}

/**
 * Actuator-disk rotor downwash airspeed at ground level (m/s).
 *
 * A 6 to 15 kg ag drone hovering low over dry ground kicks up 4 to 8 m/s dust
 * and chaff clouds into animals' faces even if quiet.
 */
export function downwashGroundSpeedMs(
  altitudeM: number,
  massKg = 7.5,
  totalRotorAreaM2 = 0.95,
): number {
  const safeAlt = Math.max(altitudeM, 1)
  const airDensity = 1.225
  const thrustN = massKg * 9.81
  // Momentum theory: fully developed slipstream velocity is 2 * v_i.
  const slipstreamV = 2 * Math.sqrt(thrustN / Math.max(2 * airDensity * totalRotorAreaM2, 0.1))
  const rotorRadius = Math.sqrt(totalRotorAreaM2 / Math.PI)
  const decay = clamp((rotorRadius * 3.8) / safeAlt, 0, 1)
  return Number((slipstreamV * decay).toFixed(2))
}

/**
 * Minimum dust-safe working altitude AGL so ground downwash stays below
 * `maxGroundWashMs` (default 1.5 m/s over dry dusty pasture).
 */
export function minDownwashSafeAltitudeM(
  dryDustyGround: boolean,
  massKg = 7.5,
  totalRotorAreaM2 = 0.95,
  maxGroundWashMs = 1.5,
): number {
  if (!dryDustyGround)
    return 12
  const airDensity = 1.225
  const slipstreamV = 2 * Math.sqrt((massKg * 9.81) / Math.max(2 * airDensity * totalRotorAreaM2, 0.1))
  const rotorRadius = Math.sqrt(totalRotorAreaM2 / Math.PI)
  return Math.max(14, Math.ceil((rotorRadius * 3.8 * slipstreamV) / Math.max(maxGroundWashMs, 0.5)))
}

/**
 * Additional tracking position uncertainty sigma (m) during midday summer
 * thermal crossover (hot sun-baked soil approaches livestock skin temperature
 * ~35 to 38 C, degrading radiometric thermal contrast).
 */
export function thermalContrastSigmaM(ambientTempC?: number, sunElevationRad?: number): number {
  if (ambientTempC == null || ambientTempC < 24)
    return 0
  const sunHigh = sunElevationRad == null ? 0.8 : clamp(sunElevationRad / 1.0, 0, 1)
  const crossover = clamp((ambientTempC - 24) / 14, 0, 1)
  return Number((crossover * sunHigh * 1.8).toFixed(2))
}

/**
 * Whether local hour sits inside statutory night quiet hours (`Nachtruhe`,
 * 22:00 to 06:00) where directional audio cues must remain muted.
 */
export function isQuietHours(hourLocal?: number): boolean {
  if (hourLocal == null || !Number.isFinite(hourLocal))
    return false
  const h = ((hourLocal % 24) + 24) % 24
  return h >= 22 || h < 6
}
