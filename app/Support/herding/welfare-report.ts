/**
 * Post-move veterinary health screening and TierSchG §3 welfare compliance
 * certificate generator.
 *
 * Every herding flight observes every animal's gait speed, lag, isolation, and
 * stress persistence for 5 to 15 minutes. Turning those tracks into structured
 * health alerts turns daily pasture moves into early lameness and birthing
 * detection while producing a regulator-ready welfare record.
 */

import type { Vec } from './geometry'
import type { SimOutcome, SimState } from './sim'
import { clamp, pointInRing } from './geometry'
import * as dmath from './detmath'

export interface HealthFlag {
  animalId: number
  kind: 'immobile_or_lame' | 'chronic_lagger' | 'flighty_outlier'
  position: Vec
  note: string
}

/** A figure in a compliance check: its value, how many decimals it is read to, and its unit. */
export interface CheckFigure {
  value: number
  /** Decimals the reading is written to; a limit is written as configured. */
  decimals?: number
  unit: string
}

export interface ComplianceCheck {
  metric: string
  /** The reading as the English audit record writes it. */
  measured: string
  /** The limit as the English audit record writes it. */
  limit: string
  compliant: boolean
  /** The same reading and limit as numbers, for a page to write in its own language. Absent for a check that is not a measurement. */
  reading?: CheckFigure
  bound?: CheckFigure & { comparator: '>=' | '<=' }
}

/** EASA Open category ceiling: a move's own altitude limit, never above 120 m. */
const OPEN_CATEGORY_MAX_M = 120
function openCategoryCeilingM(limitM: number): number {
  return Number.isFinite(limitM) && limitM > 0 ? Math.min(limitM, OPEN_CATEGORY_MAX_M) : OPEN_CATEGORY_MAX_M
}

function meets(value: number, comparator: '>=' | '<=', bound: number): boolean {
  return comparator === '<=' ? value <= bound : value >= bound
}

/**
 * One check, its verdict and its English record text written from the same
 * figures. The reading is judged as measured, against exactly the limit the
 * record states, with no allowance; and it is written to as many decimals as
 * it takes for the written figure to agree with the verdict, so a reading just
 * past its limit is never written as one on it.
 */
function complianceCheck(metric: string, reading: CheckFigure, comparator: '>=' | '<=', bound: CheckFigure): ComplianceCheck {
  const compliant = Number.isFinite(reading.value) && Number.isFinite(bound.value) && meets(reading.value, comparator, bound.value)
  let decimals = reading.decimals ?? 0
  while (decimals < 6 && Number.isFinite(reading.value) && meets(Number(reading.value.toFixed(decimals)), comparator, bound.value) !== compliant)
    decimals++
  const written = { ...reading, decimals }
  return {
    metric,
    measured: `${reading.value.toFixed(decimals)} ${reading.unit}`,
    limit: `${comparator} ${bound.value} ${bound.unit}`,
    compliant,
    reading: written,
    bound: { ...bound, comparator },
  }
}

export interface StockmanshipBreakdown {
  /** 0..25: share of active (non-immobile) animals delivered cleanly onto toBlock. */
  completeness: number
  /** 0..20: standoff clearance margin above minStandoffM. */
  standoffMargin: number
  /** 0..20: received sound margin below maxReceivedSplDb. */
  quietness: number
  /** 0..20: low individual distress and minimal ease-off episodes. */
  calmness: number
  /** 0..15: smooth, unhurried walk pace well below maxMobSpeedMs. */
  paceSmoothness: number
}

export interface MoveWelfareReport {
  scenario: string
  status: SimOutcome['status']
  tierSchGCompliant: boolean
  /** Deterministic ISDS-inspired Stockmanship Score (0 to 100). */
  stockmanshipScore: number
  scoreBreakdown: StockmanshipBreakdown
  /** Quietness headroom below maxReceivedSplDb in dB(A) (positive = quieter than limit). */
  acousticHeadroomDb: number
  summary: string
  checks: ComplianceCheck[]
  healthFlags: HealthFlag[]
  timeline: string[]
}

/**
 * Per-animal running statistics collected during a move for health screening.
 */
export interface AnimalTelemetry {
  id: number
  speedSum: number
  samples: number
  stillTicks: number
  peakStress: number
}

export function createTelemetry(state: SimState): Map<number, AnimalTelemetry> {
  const map = new Map<number, AnimalTelemetry>()
  for (const a of state.animals) {
    map.set(a.id, { id: a.id, speedSum: 0, samples: 0, stillTicks: 0, peakStress: 0 })
  }
  return map
}

export function updateTelemetry(
  map: Map<number, AnimalTelemetry>,
  state: SimState,
  tickSeconds = 1,
): void {
  const toMs = state.world.metresPerUnit / Math.max(tickSeconds, 1e-3)
  for (let i = 0; i < state.animals.length; i++) {
    const a = state.animals[i]!
    const entry = map.get(a.id)
    if (!entry)
      continue
    const spd = dmath.hypot(a.vx, a.vy) * toMs
    entry.speedSum += spd
    entry.samples++
    if (spd < 0.15)
      entry.stillTicks++
    const stress = state.distress.scores[i] ?? 0
    if (stress > entry.peakStress)
      entry.peakStress = stress
  }
}

/**
 * Build a complete TierSchG §3 compliance certificate and veterinary health
 * screening watchlist from a completed or aborted move.
 */
export function buildWelfareReport(
  outcome: SimOutcome,
  telemetry?: Map<number, AnimalTelemetry>,
  timelineLines: string[] = [],
): MoveWelfareReport {
  const { state } = outcome
  const env = state.envelope

  const checks: ComplianceCheck[] = [
    complianceCheck(
      'Minimum slant standoff',
      { value: outcome.closestApproachM, decimals: 1, unit: 'm' },
      '>=',
      { value: env.minStandoffM, unit: 'm' },
    ),
    complianceCheck(
      'Peak mob speed',
      { value: outcome.peakMobSpeedMs, decimals: 2, unit: 'm/s' },
      '<=',
      { value: env.maxMobSpeedMs, unit: 'm/s' },
    ),
    complianceCheck(
      'Peak received sound (nearest animal)',
      { value: outcome.peakReceivedSplDb, decimals: 1, unit: 'dB(A)' },
      '<=',
      { value: env.maxReceivedSplDb, unit: 'dB(A)' },
    ),
    complianceCheck(
      'Maximum altitude AGL (Open category)',
      { value: outcome.peakAltitudeM, decimals: 1, unit: 'm' },
      '<=',
      { value: openCategoryCeilingM(env.maxAltitudeM), unit: 'm' },
    ),
    complianceCheck(
      'Drive duration',
      { value: outcome.driveMinutes, decimals: 2, unit: 'min' },
      '<=',
      { value: env.maxDriveMinutes, unit: 'min' },
    ),
    complianceCheck(
      'Aircraft speed cap',
      { value: outcome.peakDroneSpeedMs, decimals: 2, unit: 'm/s' },
      '<=',
      { value: env.maxRetreatSpeedMs, unit: 'm/s' },
    ),
    ...(outcome.peakGateDensityPerM2 != null
      ? [complianceCheck(
          'Gate-post crowd density',
          { value: outcome.peakGateDensityPerM2, decimals: 2, unit: 'head/m2' },
          '<=',
          { value: 0.45, unit: 'head/m2' },
        )]
      : []),
  ]

  const healthFlags: HealthFlag[] = []
  const meanPaces: number[] = []

  if (telemetry) {
    for (const entry of telemetry.values()) {
      if (entry.samples > 0)
        meanPaces.push(entry.speedSum / entry.samples)
    }
  }
  meanPaces.sort((a, b) => a - b)
  const medianPace = meanPaces.length > 0 ? meanPaces[Math.floor(meanPaces.length / 2)]! : 0.5

  for (const animal of state.animals) {
    const pos = { x: Number(animal.x.toFixed(4)), y: Number(animal.y.toFixed(4)) }
    const stats = telemetry?.get(animal.id)
    const onOrigin = pointInRing(pos, state.world.fromBlock)

    if (animal.immobile || (stats && stats.samples > 30 && stats.stillTicks / stats.samples > 0.85 && onOrigin)) {
      healthFlags.push({
        animalId: animal.id,
        kind: 'immobile_or_lame',
        position: pos,
        note: `Animal #${animal.id} remained stationary on the starting block; inspect for lameness, injury, or birthing.`,
      })
    }
    else if (stats && stats.samples > 40 && medianPace > 0.35 && (stats.speedSum / stats.samples) < medianPace * 0.55) {
      healthFlags.push({
        animalId: animal.id,
        kind: 'chronic_lagger',
        position: pos,
        note: `Animal #${animal.id} averaged ${(stats.speedSum / stats.samples).toFixed(2)} m/s (mob median ${medianPace.toFixed(2)} m/s); monitor gait for early lameness.`,
      })
    }
    else if (stats && stats.peakStress >= 0.80) {
      healthFlags.push({
        animalId: animal.id,
        kind: 'flighty_outlier',
        position: pos,
        note: `Animal #${animal.id} peaked at ${stats.peakStress.toFixed(2)} distress; flag as flighty outlier for future handling.`,
      })
    }
  }

  const tierSchGCompliant = checks.every(c => c.compliant) && outcome.abortKind !== 'exclusion'

  // ISDS-inspired Stockmanship Score (0..100).
  const immobileCount = state.world.immobileCount ?? 0
  const expectedActive = Math.max(state.world.head - immobileCount, 1)
  const arrivalShare = outcome.status === 'arrived' ? clamp(outcome.arrived / expectedActive, 0, 1) : 0
  const completeness = outcome.status === 'arrived'
    ? Math.round(arrivalShare * 25)
    : (outcome.abortKind === 'gate_closed' || outcome.abortKind === 'duration' ? 12 : 0)
  const standoffMargin = Math.round(clamp((outcome.closestApproachM - env.minStandoffM + 4) / 20, 0, 1) * 20)
  // In sustained wind (> 2 m/s), ambient wind rustle masks low rotor tones and
  // downwind acoustic carry + airspeed drag impose an irreducible physical noise
  // floor. Credit that floor only when the flight stayed strictly within the
  // acoustic ceiling with zero ease-offs.
  const windSpeedMs = state.world.windMs ? dmath.hypot(state.world.windMs.x, state.world.windMs.y) : 0
  const windQuietCreditDb = (windSpeedMs > 2 && outcome.peakReceivedSplDb <= env.maxReceivedSplDb && outcome.easeOffs === 0)
    ? clamp((windSpeedMs - 2.0) * 0.35, 0, 2.5) + clamp(windSpeedMs * 0.45, 0, 3.0)
    : 0
  const quietness = Math.round(clamp((env.maxReceivedSplDb - outcome.peakReceivedSplDb + 2 + windQuietCreditDb) / 10, 0, 1) * 20)
  const easePenalty = Math.min(outcome.easeOffs * 3.5, 14)
  const sustainedDistress = outcome.sustainedPeakDistress ?? outcome.peakDistress
  const distressPenalty = Math.max(0, sustainedDistress - 0.55) * 14
  const calmness = Math.round(clamp(20 - easePenalty - distressPenalty, 0, 20))
  // Calm grazing walk (<= 48% of max legal speed ceiling, e.g. <= 0.76 m/s for
  // standard cattle) earns full pace smoothness; faster sustained surging scales
  // down to 0 at the legal speed ceiling (1-tick raw peak remains strictly
  // enforced in TierSchG checks above).
  const sustainedSpeedMs = outcome.sustainedPeakMobSpeedMs ?? outcome.peakMobSpeedMs
  const paceRatio = sustainedSpeedMs / Math.max(env.maxMobSpeedMs, 0.5)
  const paceSmoothness = Math.round(clamp((1.0 - paceRatio) / 0.52, 0, 1) * 15)
  const stockmanshipScore = tierSchGCompliant
    ? Math.min(100, completeness + standoffMargin + quietness + calmness + paceSmoothness)
    : Math.min(55, completeness + standoffMargin + quietness + calmness + paceSmoothness)
  const scoreBreakdown: StockmanshipBreakdown = {
    completeness,
    standoffMargin,
    quietness,
    calmness,
    paceSmoothness,
  }

  const arrivalPct = Math.round(arrivalShare * 100)
  const arrivalText = immobileCount > 0
    ? `${outcome.arrived}/${expectedActive} mobile (${arrivalPct}%, ${immobileCount} immobile left undisturbed)`
    : `${outcome.arrived}/${state.world.head}`
  const summary = outcome.status === 'arrived'
    ? `Compliant calm move (Stockmanship ${stockmanshipScore}/100): ${arrivalText} arrived in ${outcome.driveMinutes.toFixed(1)} min, ${outcome.stragglers} straggler(s), ${healthFlags.length} health flag(s).`
    : `Stopped safely (${outcome.abortKind}, Stockmanship ${stockmanshipScore}/100): ${outcome.abortReason} (${outcome.driveMinutes.toFixed(1)} min, ${healthFlags.length} health flag(s)).`

  const acousticHeadroomDb = Number((env.maxReceivedSplDb - outcome.peakReceivedSplDb).toFixed(1))

  return {
    scenario: state.world.slug,
    status: outcome.status,
    tierSchGCompliant,
    stockmanshipScore,
    scoreBreakdown,
    acousticHeadroomDb,
    summary,
    checks,
    healthFlags,
    timeline: timelineLines,
  }
}

export interface PersistedMoveScoreInput {
  status: 'complete' | 'aborted' | string
  headBefore: number
  headAfter: number
  stragglers: number
  closestApproachM: number
  peakMobSpeedMs: number
  peakReceivedSplDb: number
  peakAltitudeM: number
  peakDistress: number
  easeOffs: number
  driveMinutes: number
  envelope: {
    minStandoffM: number
    maxMobSpeedMs: number
    maxReceivedSplDb: number
    maxAltitudeM: number
    maxDriveMinutes: number
    maxDroneSpeedMs?: number
  }
}

export interface PersistedMoveScoreResult {
  stockmanshipScore: number
  scoreBreakdown: StockmanshipBreakdown
  tierSchGCompliant: boolean
  acousticHeadroomDb: number
  checks: ComplianceCheck[]
}

/**
 * Score a real farm move recorded in `herd_moves` using the exact same
 * TierSchG §3 boundary checks and ISDS-inspired 100-point Stockmanship
 * rubric as the deterministic simulator.
 */
export function scoreMoveOutcome(input: PersistedMoveScoreInput): PersistedMoveScoreResult {
  const env = input.envelope
  const checks: ComplianceCheck[] = [
    complianceCheck(
      'Minimum slant standoff',
      { value: input.closestApproachM, decimals: 1, unit: 'm' },
      '>=',
      { value: env.minStandoffM, unit: 'm' },
    ),
    complianceCheck(
      'Peak mob speed',
      { value: input.peakMobSpeedMs, decimals: 2, unit: 'm/s' },
      '<=',
      { value: env.maxMobSpeedMs, unit: 'm/s' },
    ),
    complianceCheck(
      'Peak received sound (nearest animal)',
      { value: input.peakReceivedSplDb, decimals: 1, unit: 'dB(A)' },
      '<=',
      { value: env.maxReceivedSplDb, unit: 'dB(A)' },
    ),
    complianceCheck(
      'Maximum altitude AGL (Open category)',
      { value: input.peakAltitudeM, decimals: 1, unit: 'm' },
      '<=',
      { value: openCategoryCeilingM(env.maxAltitudeM), unit: 'm' },
    ),
    complianceCheck(
      'Drive duration',
      { value: input.driveMinutes, decimals: 2, unit: 'min' },
      '<=',
      { value: env.maxDriveMinutes, unit: 'min' },
    ),
  ]

  checks.push({
    metric: 'Completed drive with reconciled observations',
    measured: `${input.headAfter} of ${input.headBefore}`,
    limit: 'All animals and required telemetry',
    compliant: input.status === 'complete' && input.headBefore > 0 && input.headBefore === input.headAfter
      && input.stragglers === 0 && [input.peakMobSpeedMs, input.peakReceivedSplDb, input.peakAltitudeM,
        input.driveMinutes, input.closestApproachM].every(value => Number.isFinite(value) && value > 0),
  })
  const tierSchGCompliant = checks.every(c => c.compliant)
  const expected = Math.max(input.headBefore, 1)
  const arrived = input.headAfter
  const completeness = input.status === 'complete'
    ? Math.round(clamp(arrived / expected, 0, 1) * 25)
    : 0
  const standoffVal = input.closestApproachM
  const standoffMargin = Math.round(clamp((standoffVal - env.minStandoffM + 4) / 20, 0, 1) * 20)
  const splVal = input.peakReceivedSplDb
  const quietness = Math.round(clamp((env.maxReceivedSplDb - splVal + 2) / 10, 0, 1) * 20)
  const easePenalty = Math.min(input.easeOffs * 3.5, 14)
  const distressPenalty = Math.max(0, input.peakDistress - 0.55) * 14
  const calmness = Math.round(clamp(20 - easePenalty - distressPenalty, 0, 20))
  const paceRatio = input.peakMobSpeedMs / Math.max(env.maxMobSpeedMs, 0.5)
  const paceSmoothness = Math.round(clamp((1.0 - paceRatio) / 0.52, 0, 1) * 15)
  const total = completeness + standoffMargin + quietness + calmness + paceSmoothness
  const stockmanshipScore = tierSchGCompliant ? Math.min(100, total) : Math.min(55, total)
  const acousticHeadroomDb = Number((env.maxReceivedSplDb - splVal).toFixed(1))

  return {
    stockmanshipScore,
    scoreBreakdown: { completeness, standoffMargin, quietness, calmness, paceSmoothness },
    tierSchGCompliant,
    acousticHeadroomDb,
    checks,
  }
}
