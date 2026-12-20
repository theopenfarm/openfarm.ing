/**
 * Deterministic perception smoothing, ID-swap outlier rejection, and
 * short-term occlusion coasting between raw RGB/thermal detections and
 * `pilot.ts`.
 *
 * Real onboard trackers suffer from three failure modes that a raw simulator
 * hides:
 *  1. **1 to 1.5 m bounding-box jitter** at 40 to 70 m slant range, which
 *     creates fake velocity, turn-rate, and startle spikes.
 *  2. **Brief occlusions** behind solitary trees, hedges, or closely packed
 *     neighbours (2 to 3 s), which should coast smoothly rather than tripping
 *     a false perception-loss abort.
 *  3. **ID-swap teleports** when two animals cross paths, which produce
 *     physically impossible 8 to 15 m/s single-frame jumps.
 *
 * Pure and deterministic: no clocks, no randomness.
 */

import type { Track } from './distress'
import type { Vec } from './geometry'
import { smoothTurn } from './distress'
import { add, clamp, distance, scale, sub } from './geometry'
import * as dmath from './detmath'

export interface TrackFilterConfig {
  /** Alpha-beta position gain (0..1). Lower = smoother against detector jitter. */
  alpha?: number
  /** Alpha-beta velocity gain (0..1). */
  beta?: number
  /** Reject single-frame jumps faster than this physical speed ceiling (m/s). */
  maxPlausibleSpeedMs?: number
  /** How long a missing track coasts before being dropped (seconds). */
  maxCoastSeconds?: number
}

interface FilteredEntry {
  id: string | number
  position: Vec
  velocity: Vec
  prevVelocity: Vec
  turnRate: number
  sizeClass?: 'adult' | 'juvenile'
  /** Seconds since last raw observation. */
  missedSeconds: number
  /** Running position residual uncertainty, in metres (used to inflate CBF). */
  sigmaM: number
}

export interface TrackFilterResult {
  tracks: Track[]
  /** Number of tracks currently coasting through brief occlusion. */
  coastingCount: number
  /** Number of impossible ID-swap / teleport jumps rejected this tick. */
  rejectedJumps: number
  /** Number of previously coasting tracks smoothly reacquired this tick. */
  reacquiredCount: number
  /** 90th-percentile tracking uncertainty in metres (inflates standoff barrier). */
  uncertaintySigmaM: number
}

const DEFAULT_ALPHA = 0.45
const DEFAULT_BETA = 0.25
const DEFAULT_MAX_PLAUSIBLE_MS = 6.5
const DEFAULT_MAX_COAST_S = 4.0

export class TrackFilter {
  private readonly entries = new Map<string | number, FilteredEntry>()
  private readonly alpha: number
  private readonly beta: number
  private readonly maxPlausibleSpeedMs: number
  private readonly maxCoastSeconds: number

  constructor(config: TrackFilterConfig = {}) {
    this.alpha = clamp(config.alpha ?? DEFAULT_ALPHA, 0.05, 1.0)
    this.beta = clamp(config.beta ?? DEFAULT_BETA, 0.02, 0.9)
    this.maxPlausibleSpeedMs = Math.max(config.maxPlausibleSpeedMs ?? DEFAULT_MAX_PLAUSIBLE_MS, 2.5)
    this.maxCoastSeconds = Math.max(config.maxCoastSeconds ?? DEFAULT_MAX_COAST_S, 0)
  }

  /** Reset all tracked state (for a fresh move). */
  reset(): void {
    this.entries.clear()
  }

  /**
   * Ingest one frame of raw detector tracks and return smoothed, outlier-free,
   * occlusion-coasted tracks ready for `pilot.ts`.
   */
  update(rawTracks: Track[], metresPerUnit: number, tickSeconds: number): TrackFilterResult {
    const dt = Math.max(tickSeconds, 1e-3)
    const seen = new Set<string | number>()
    let rejectedJumps = 0
    let coastingCount = 0
    let reacquiredCount = 0

    // Continuous-time equivalent alpha-beta gains so 5 Hz / 10 Hz onboard
    // detectors match the exact physical smoothing time constant of 1 Hz.
    const effAlpha = Math.abs(dt - 1) < 1e-6
      ? this.alpha
      : clamp(1 - dmath.pow(1 - this.alpha, dt), 0.04, 1.0)
    const effBeta = Math.abs(dt - 1) < 1e-6
      ? this.beta
      : clamp(1 - dmath.pow(1 - this.beta, dt), 0.015, 0.9)

    const coastDecay = dmath.pow(0.80, dt)
    const jumpDecay = dmath.pow(0.82, dt)
    const idleTurnDecay = dmath.pow(0.75, dt)
    const sigmaAlpha = 1 - dmath.exp(-dt / 4.5)

    for (let i = 0; i < rawTracks.length; i++) {
      const raw = rawTracks[i]!
      if (!Number.isFinite(raw.position.x) || !Number.isFinite(raw.position.y))
        continue
      const id = raw.id ?? `anon-${i}`
      if (seen.has(id))
        continue
      seen.add(id)

      const rawVx = Number.isFinite(raw.velocity.x) ? raw.velocity.x : 0
      const rawVy = Number.isFinite(raw.velocity.y) ? raw.velocity.y : 0

      const existing = this.entries.get(id)
      if (!existing) {
        this.entries.set(id, {
          id,
          position: { ...raw.position },
          velocity: { x: rawVx, y: rawVy },
          prevVelocity: raw.prevVelocity && Number.isFinite(raw.prevVelocity.x) && Number.isFinite(raw.prevVelocity.y)
            ? { ...raw.prevVelocity }
            : { x: rawVx, y: rawVy },
          turnRate: Number.isFinite(raw.turnRate) ? raw.turnRate : 0,
          sizeClass: raw.sizeClass,
          missedSeconds: 0,
          sigmaM: 0.5,
        })
        continue
      }

      // Predict position from previous smoothed velocity (units/tick).
      const wasCoasting = existing.missedSeconds > 0
      const gapTicks = Math.max(1, (dt + existing.missedSeconds) / dt)
      const predicted = add(existing.position, existing.velocity)
      const residual = sub(raw.position, predicted)
      const jumpM = distance(raw.position, existing.position) * metresPerUnit
      const jumpSpeedMs = jumpM / Math.max(dt + existing.missedSeconds, dt)

      if (jumpSpeedMs > this.maxPlausibleSpeedMs) {
        // Impossible single-frame teleport (likely ID swap): coast smoothly
        // instead of injecting a fake startle spike.
        rejectedJumps++
        existing.prevVelocity = { ...existing.velocity }
        existing.velocity = scale(existing.velocity, jumpDecay)
        existing.position = add(existing.position, existing.velocity)
        existing.missedSeconds += dt
        existing.sigmaM = clamp(existing.sigmaM + 0.6 * dt, 0.3, 4.0)
        continue
      }

      if (wasCoasting)
        reacquiredCount++

      const prevVel = { ...existing.velocity }
      const nextPos = add(predicted, scale(residual, effAlpha))
      // Normalize velocity innovation across multi-tick occlusion gaps so
      // reappearing from behind a tree/hedge never injects a fake 3x startle spike.
      const velResidual = wasCoasting ? scale(residual, 1 / gapTicks) : residual
      const nextVel = add(existing.velocity, scale(velResidual, effBeta))
      const residualM = distance(raw.position, predicted) * metresPerUnit

      existing.prevVelocity = prevVel
      existing.position = nextPos
      existing.velocity = nextVel
      // Only update turn-rate when smoothed speed is well above noise floor
      // (~0.48 m/s); below that, heading vectors are dominated by detector jitter.
      const smoothedSpeedMs = (dmath.hypot(nextVel.x, nextVel.y) * metresPerUnit) / dt
      existing.turnRate = smoothedSpeedMs >= 0.48
        ? smoothTurn(existing.turnRate, prevVel, nextVel, 0.20, dt)
        : existing.turnRate * idleTurnDecay
      existing.sizeClass = raw.sizeClass ?? existing.sizeClass
      existing.missedSeconds = 0
      existing.sigmaM = existing.sigmaM * (1 - sigmaAlpha) + clamp(residualM, 0.2, 4.0) * sigmaAlpha
    }

    // Coast briefly missing tracks and expire prolonged dropouts.
    const output: Track[] = []
    const sigmas: number[] = []

    for (const [id, entry] of this.entries.entries()) {
      if (!seen.has(id)) {
        entry.missedSeconds += dt
        if (entry.missedSeconds > this.maxCoastSeconds) {
          this.entries.delete(id)
          continue
        }
        coastingCount++
        entry.prevVelocity = { ...entry.velocity }
        entry.velocity = scale(entry.velocity, coastDecay)
        entry.position = add(entry.position, entry.velocity)
        entry.sigmaM = clamp(entry.sigmaM + 0.45 * dt, 0.3, 4.5)
      }

      sigmas.push(entry.sigmaM)
      output.push({
        id: entry.id,
        position: { ...entry.position },
        velocity: { ...entry.velocity },
        prevVelocity: { ...entry.prevVelocity },
        turnRate: entry.turnRate,
        sizeClass: entry.sizeClass,
      })
    }

    sigmas.sort((a, b) => a - b)
    const uncertaintySigmaM = sigmas.length > 0
      ? Number(sigmas[Math.floor(0.9 * (sigmas.length - 1))]!.toFixed(2))
      : 0

    return {
      tracks: output,
      coastingCount,
      rejectedJumps,
      reacquiredCount,
      uncertaintySigmaM,
    }
  }
}
