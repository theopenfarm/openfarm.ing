/**
 * Real-world field-readiness physics models for automated herding:
 *
 *  1. **Battery & wind-adjusted Return-To-Home (RTH) energy model**: models
 *     multirotor hover, climb-thrust, and airspeed-drag drain plus the
 *     headwind-adjusted energy needed to glide home with an 18% reserve floor.
 *  2. **2D terrain heightfield**: smooth Gaussian hills, ridges, and gullies
 *     providing exact elevation (m) and analytical slope gradients anywhere in
 *     the paddock for realistic AGL clearance and gravitational herd pacing.
 *  3. **Weather & perception-confidence coupling**: maps rain, fog/visibility,
 *     and midday thermal crossover (ambient temp approaching livestock body
 *     temperature ~38 C) into tracker uncertainty (`uncertaintySigmaM`),
 *     jitter, and dropout so the controller automatically widens standoff and
 *     slows down when detection confidence drops.
 *  4. **Persistent per-herd learning**: captures empirical flight-zone radius,
 *     working altitude floor, and flighty/defensive traits from completed moves
 *     so subsequent moves warm-start at the exact parameters that kept that mob
 *     calm previously.
 */

import type { Ring, Vec } from './geometry'
import { clamp, distance, dot, length, normalise, ringCentroid, sub, vec } from './geometry'
import * as dmath from './detmath'

/** A smooth 2D topographic feature (positive = hill/ridge, negative = gully/creek). */
export interface TerrainFeature {
  center: Vec
  /** Horizontal half-width radius in metres. */
  radiusM: number
  /** Peak elevation delta in metres (+hill, -gully). */
  heightM: number
}

/** Weather / atmospheric factors that degrade optical or thermal animal tracking. */
export interface PerceptionWeather {
  /** Precipitation intensity in mm/hr (0 = dry). */
  rainMmHr?: number
  /** Horizontal visibility in metres (defaults to clear > 2000 m). */
  visibilityM?: number
  /** Ambient air temperature in Celsius (thermal crossover peaks around 35 to 41 C). */
  ambientTempC?: number
}

/** Learned calm-handling memory persisted across moves for a specific herd. */
export interface HerdPriorKnowledge {
  /** Empirically measured calm flight-zone radius in metres (0 = unknown). */
  observedFlightZoneM?: number
  /** Learned quiet working altitude floor in metres AGL. */
  preferredMinAltitudeM?: number
  /** Learned standoff floor in metres. */
  preferredMinStandoffM?: number
  /** True if prior moves detected flighty individuals needing a high working floor. */
  flightyMobDetected?: boolean
  /** True if prior moves detected a protective/defensive animal challenging close flight. */
  defensiveMobDetected?: boolean
  /** Count of completed calm moves (habituation maturity). */
  calmMovesCompleted?: number
}

/** Nominal quiet agricultural multirotor hover drain (%/s, ~35 min hover endurance). */
const BASE_HOVER_DRAIN_PCT_S = 0.047
/** Mandatory aviation landing reserve (%) kept intact on touchdown at home. */
export const MANDATORY_LANDING_RESERVE_PCT = 18

/**
 * Compute battery percentage consumed during one tick (`dt` seconds) given
 * horizontal ground velocity, vertical climb speed, and ambient wind.
 */
export function computeBatteryDrainPct(
  horizontalVelMs: Vec,
  verticalVelMs: number,
  windMs: Vec | undefined,
  dt: number,
): number {
  const safeDt = Math.max(dt, 1e-3)
  const airVel = windMs ? sub(horizontalVelMs, windMs) : horizontalVelMs
  const airspeedMs = length(airVel)
  const climbMs = Math.max(0, verticalVelMs)
  const descentRecovery = Math.min(0, verticalVelMs) * 0.004
  const drainPerSec = Math.max(
    BASE_HOVER_DRAIN_PCT_S * 0.7,
    BASE_HOVER_DRAIN_PCT_S
    + climbMs * 0.025
    + airspeedMs * airspeedMs * 0.0018
    + descentRecovery,
  )
  return drainPerSec * safeDt
}

/**
 * Compute the wind-adjusted battery reserve (%) required to fly safely from
 * `position` back to `home` plus the mandatory 18% landing reserve.
 */
export function computeRthReservePct(
  position: Vec,
  home: Vec,
  metresPerUnit: number,
  windMs?: Vec,
  returnCruiseMs = 6.0,
): number {
  const distM = distance(position, home) * Math.max(metresPerUnit, 1)
  if (distM <= 1)
    return MANDATORY_LANDING_RESERVE_PCT

  const toHome = normalise(sub(home, position))
  // Wind component helping (+tailwind) or opposing (-headwind) the return leg.
  const alongWindMs = windMs ? dot(windMs, toHome) : 0
  // If headwind reduces return ground speed to <= 1.0 m/s, require 100% reserve (immediate abort/RTH).
  if (returnCruiseMs + alongWindMs <= 1.0)
    return 100
  const effectiveGroundMs = returnCruiseMs + alongWindMs
  const returnSeconds = distM / effectiveGroundMs
  // Airspeed during return cruise is ground speed minus wind vector.
  const returnGroundVel = { x: toHome.x * effectiveGroundMs, y: toHome.y * effectiveGroundMs }
  const returnDrain = computeBatteryDrainPct(returnGroundVel, 0.15, windMs, returnSeconds)
  // Add 1.25x contingency buffer for climb-out detour around the herd.
  return Number((MANDATORY_LANDING_RESERVE_PCT + returnDrain * 1.25).toFixed(2))
}

/**
 * Evaluate elevation (metres above reference datum) at normalised field point
 * `pos`, combining optional uniform corridor slope with any 2D Gaussian hills,
 * ridges, or gullies.
 */
export function elevationAtM(
  pos: Vec,
  metresPerUnit: number,
  features?: TerrainFeature[],
  uniformSlopeDeg?: number,
  fromBlock?: Ring,
  toBlock?: Ring,
): number {
  let elev = 0

  if (uniformSlopeDeg && Math.abs(uniformSlopeDeg) > 0.1 && fromBlock && toBlock) {
    const origin = ringCentroid(fromBlock)
    const axis = normalise(sub(ringCentroid(toBlock), origin))
    const alongM = dot(sub(pos, origin), axis) * metresPerUnit
    elev += alongM * dmath.tan((clamp(uniformSlopeDeg, -25, 25) * Math.PI) / 180)
  }

  if (features && features.length > 0) {
    for (const f of features) {
      const rM = Math.max(f.radiusM, 8)
      const dM = distance(pos, f.center) * metresPerUnit
      const u = dM / rM
      if (u < 4.5)
        elev += f.heightM * dmath.exp(-0.5 * u * u)
    }
  }

  return elev
}

/**
 * Analytical downhill unit-scaled slope force vector (`-grad(elevation)`) at
 * `pos`, returning grade components (rise / run, dimensionless) pointing
 * downhill so animals naturally accelerate slightly downhill and pace gently
 * uphill across real rolling terrain.
 */
export function terrainDownhillGradeAt(
  pos: Vec,
  metresPerUnit: number,
  features?: TerrainFeature[],
  uniformSlopeDeg?: number,
  fromBlock?: Ring,
  toBlock?: Ring,
): Vec {
  let gx = 0
  let gy = 0

  if (uniformSlopeDeg && Math.abs(uniformSlopeDeg) > 0.1 && fromBlock && toBlock) {
    const axis = normalise(sub(ringCentroid(toBlock), ringCentroid(fromBlock)))
    const grade = dmath.tan((clamp(uniformSlopeDeg, -25, 25) * Math.PI) / 180)
    // Positive uniformSlopeDeg = uphill along axis -> downhill points along -axis.
    gx -= axis.x * grade
    gy -= axis.y * grade
  }

  if (features && features.length > 0) {
    for (const f of features) {
      const rM = Math.max(f.radiusM, 8)
      const dxM = (pos.x - f.center.x) * metresPerUnit
      const dyM = (pos.y - f.center.y) * metresPerUnit
      const d2 = dxM * dxM + dyM * dyM
      const invR2 = 1 / (rM * rM)
      if (d2 * invR2 < 20) {
        const expTerm = dmath.exp(-0.5 * d2 * invR2)
        // d(elev)/dx = -heightM * (dxM / rM^2) * exp(...)
        // downhill = -grad(elev) = +heightM * (dxM / rM^2) * exp(...)
        const coeff = f.heightM * invR2 * expTerm
        gx += dxM * coeff
        gy += dyM * coeff
      }
    }
  }

  // Cap extreme synthetic grades at +-0.45 (~24 deg) for numerical stability.
  const mag = dmath.hypot(gx, gy)
  if (mag > 0.45) {
    const s = 0.45 / mag
    return vec(gx * s, gy * s)
  }
  return vec(gx, gy)
}

/**
 * Compute perception uncertainty inflation (metres), added tracker jitter (m),
 * and added per-tick dropout probability from weather and thermal crossover.
 */
export function perceptionDegradationFromWeather(weather?: PerceptionWeather): {
  uncertaintySigmaM: number
  extraJitterM: number
  extraDropoutRate: number
  approachSpeedScale: number
} {
  if (!weather)
    return { uncertaintySigmaM: 0, extraJitterM: 0, extraDropoutRate: 0, approachSpeedScale: 1 }

  // Rain degrades both optical contrast and radar/thermal scatter.
  const rain = clamp(weather.rainMmHr ?? 0, 0, 25)
  const rainSigma = rain > 0.5 ? clamp((rain - 0.5) * 0.45, 0, 7.5) : 0

  // Fog / low visibility (< 1200 m) reduces camera tracking sharpness.
  const vis = weather.visibilityM ?? 5000
  const fogSeverity = vis < 1200 ? clamp((1200 - vis) / 1000, 0, 1) : 0
  const fogSigma = fogSeverity * 8.0

  // Midday thermal crossover: ground surface approaches livestock coat
  // temperature (~38 C), reducing LWIR thermal foreground contrast.
  const temp = weather.ambientTempC
  const thermalCrossover = temp != null && temp >= 33 && temp <= 43
    ? Math.max(0, 1 - Math.abs(temp - 38) / 5) * 5.0
    : 0

  const uncertaintySigmaM = Number((rainSigma + fogSigma + thermalCrossover).toFixed(2))
  const extraJitterM = Number((uncertaintySigmaM * 0.15).toFixed(2))
  const extraDropoutRate = Number(clamp(uncertaintySigmaM * 0.008, 0, 0.18).toFixed(3))
  // Slow approach smoothly as tracking confidence drops (down to 0.65x in dense fog/rain).
  const approachSpeedScale = Number(clamp(1 - uncertaintySigmaM * 0.025, 0.65, 1).toFixed(2))

  return { uncertaintySigmaM, extraJitterM, extraDropoutRate, approachSpeedScale }
}

/**
 * 3D terrain line-of-sight (LOS) raycast between an aircraft at `droneAltM` AGL
 * and a ground animal at `animalPos`. Returns `false` when an intervening hill
 * crest rises above the optical sightline.
 */
export function hasTerrainLineOfSight(
  dronePos: Vec,
  droneAltM: number,
  animalPos: Vec,
  metresPerUnit: number,
  features?: TerrainFeature[],
  samples = 6,
): boolean {
  if (!features || features.length === 0)
    return true
  const droneGroundM = elevationAtM(dronePos, metresPerUnit, features)
  const animalGroundM = elevationAtM(animalPos, metresPerUnit, features)
  const startZ = droneGroundM + Math.max(droneAltM, 1)
  // Animal shoulder/head visibility sits ~1.3 m above local pasture surface.
  const endZ = animalGroundM + 1.3
  const steps = Math.max(2, Math.floor(samples))
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    const samplePt = vec(
      dronePos.x + (animalPos.x - dronePos.x) * t,
      dronePos.y + (animalPos.y - dronePos.y) * t,
    )
    const rayZ = startZ + (endZ - startZ) * t
    const groundZ = elevationAtM(samplePt, metresPerUnit, features)
    if (groundZ > rayZ + 0.5)
      return false
  }
  return true
}
