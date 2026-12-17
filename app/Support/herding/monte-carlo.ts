/**
 * Deterministic multi-seed Monte Carlo robustness verifier.
 *
 * Single-seed regression tests prove repeatability; sweeping many seeds plus
 * realistic wind and slope perturbations proves that standoff, acoustic, and
 * road-safety invariants hold across varied herd layouts and weather.
 */

import type { World } from './sim'
import { distanceToNearestRing, pointInRing, rng, vec } from './geometry'
import { createSim, RANDOM_FORMATIONS, step, worldEnvelope } from './sim'
import { buildWelfareReport } from './welfare-report'

export interface MonteCarloOptions {
  /** Number of deterministic seed trials to run (default 10). */
  trials?: number
  /** Perturb wind by up to +-N m/s per axis across trials. */
  windJitterMs?: number
  /** Perturb terrain slope by up to +-N degrees across trials. */
  slopeJitterDeg?: number
  /** Cycle across all 5 paddock-wide random formations when true. */
  randomFormations?: boolean
  /** Max ticks per trial. */
  maxTicks?: number
}

export interface MonteCarloSummary {
  scenario: string
  trials: number
  arrivedCount: number
  abortedCount: number
  roadTrespasses: number
  standoffBreaches: number
  noiseBreaches: number
  obstacleBreaches: number
  worstClosestM: number
  worstPeakSplDb: number
  worstDriveMinutes: number
  maxPeakDistress: number
  maxEaseOffs: number
  avgStockmanshipScore: number
  minStockmanshipScore: number
  avgArrivedShare: number
  passRate: number
}

/**
 * Run a deterministic multi-seed sweep against `baseWorld` and report safety
 * and completion invariants across all trials.
 */
export function verifyAcrossSeeds(
  baseWorld: World,
  options: MonteCarloOptions = {},
): MonteCarloSummary {
  const trials = Math.max(1, Math.min(options.trials ?? 10, 50))
  const windJitter = options.windJitterMs ?? 0
  const slopeJitter = options.slopeJitterDeg ?? 0
  const maxTicks = options.maxTicks ?? 1800

  const env = worldEnvelope(baseWorld)
  let arrivedCount = 0
  let abortedCount = 0
  let roadTrespasses = 0
  let standoffBreaches = 0
  let noiseBreaches = 0
  let obstacleBreaches = 0
  let worstClosestM = Number.POSITIVE_INFINITY
  let worstPeakSplDb = 0
  let worstDriveMinutes = 0
  let maxPeakDistress = 0
  let maxEaseOffs = 0
  let scoreSum = 0
  let minStockmanshipScore = 100
  let arrivedShareSum = 0

  for (let i = 0; i < trials; i++) {
    const trialSeed = baseWorld.seed + i * 9973
    const rand = rng(trialSeed + 17)
    const windMs = windJitter > 0
      ? {
          x: (baseWorld.windMs?.x ?? 0) + (rand() - 0.5) * 2 * windJitter,
          y: (baseWorld.windMs?.y ?? 0) + (rand() - 0.5) * 2 * windJitter,
        }
      : baseWorld.windMs
    const terrainSlopeDeg = slopeJitter > 0
      ? (baseWorld.terrainSlopeDeg ?? 0) + (rand() - 0.5) * 2 * slopeJitter
      : baseWorld.terrainSlopeDeg

    const world: World = {
      ...baseWorld,
      seed: trialSeed,
      windMs,
      terrainSlopeDeg,
      formation: options.randomFormations ? RANDOM_FORMATIONS[i % RANDOM_FORMATIONS.length] : baseWorld.formation,
    }

    let state = createSim(world)
    let peakDistress = 0
    while (state.tick < maxTicks && state.status === 'driving') {
      state = step(state)
      if (state.distress.peak > peakDistress)
        peakDistress = state.distress.peak
      for (const hazard of world.hazards) {
        for (const a of state.animals) {
          if (pointInRing(vec(a.x, a.y), hazard.ring))
            roadTrespasses++
        }
      }
      for (const obs of world.airspaceObstacles ?? []) {
        if (state.altitudeM < obs.maxHeightM + 8 && distanceToNearestRing(state.drone, [obs.ring]) * world.metresPerUnit < 4)
          obstacleBreaches++
      }
    }

    if (state.status === 'arrived')
      arrivedCount++
    else if (state.status === 'aborted')
      abortedCount++

    if (state.closestApproachM < env.minStandoffM - 0.2)
      standoffBreaches++
    if (state.peakReceivedSplDb > env.maxReceivedSplDb + 1.0)
      noiseBreaches++

    worstClosestM = Math.min(worstClosestM, state.closestApproachM)
    worstPeakSplDb = Math.max(worstPeakSplDb, state.peakReceivedSplDb)
    worstDriveMinutes = Math.max(worstDriveMinutes, state.driveMinutes)
    maxPeakDistress = Math.max(maxPeakDistress, peakDistress)
    maxEaseOffs = Math.max(maxEaseOffs, state.easeOffs)

    const arrived = state.animals.filter(a => pointInRing(vec(a.x, a.y), world.toBlock)).length
    arrivedShareSum += arrived / Math.max(world.head, 1)

    const report = buildWelfareReport({
      status: state.status,
      ticks: state.tick,
      driveMinutes: Number(state.driveMinutes.toFixed(2)),
      peakMobSpeedMs: Number(state.peakMobSpeedMs.toFixed(2)),
      closestApproachM: Number(state.closestApproachM.toFixed(1)),
      peakAltitudeM: Number(state.peakAltitudeM.toFixed(1)),
      peakReceivedSplDb: Number(state.peakReceivedSplDb.toFixed(1)),
      peakDroneSpeedMs: Number(state.peakDroneSpeedMs.toFixed(2)),
      easeOffs: state.easeOffs,
      speakerCues: state.memory.speakerCueCount,
      observedFlightZoneM: state.memory.observedFlightZoneM,
      peakDistress: Number(peakDistress.toFixed(3)),
      stragglers: state.stragglers,
      arrived,
      abortReason: state.abort?.reason ?? '',
      abortKind: state.abort?.kind ?? '',
      standoffM: state.standoffM,
      corridor: state.corridor,
      state,
    })
    scoreSum += report.stockmanshipScore
    minStockmanshipScore = Math.min(minStockmanshipScore, report.stockmanshipScore)
  }

  return {
    scenario: baseWorld.slug,
    trials,
    arrivedCount,
    abortedCount,
    roadTrespasses,
    standoffBreaches,
    noiseBreaches,
    obstacleBreaches,
    worstClosestM: Number(worstClosestM.toFixed(1)),
    worstPeakSplDb: Number(worstPeakSplDb.toFixed(1)),
    worstDriveMinutes: Number(worstDriveMinutes.toFixed(2)),
    maxPeakDistress: Number(maxPeakDistress.toFixed(2)),
    maxEaseOffs,
    avgStockmanshipScore: Number((scoreSum / trials).toFixed(1)),
    minStockmanshipScore,
    avgArrivedShare: Number((arrivedShareSum / trials).toFixed(3)),
    passRate: Number((arrivedCount / trials).toFixed(3)),
  }
}
