/**
 * Deterministic black-box flight recorder and human-readable narrative
 * timeline for automated herding moves.
 *
 * Captures compact key events (phase transitions, ease-off episodes, human/dog
 * yields, speaker cues, gate-balk sweeps, arrival, and aborts) so every move
 * can be audited tick-by-tick by both farmers and welfare inspectors under
 * TierSchG §3.
 */

import type { DogManeuver, PilotPhase } from './pilot-types'
import type { SimState } from './sim'

export interface FlightLogEntry {
  tick: number
  timestamp: string
  phase: PilotPhase
  maneuver: DogManeuver
  kind: 'phase' | 'maneuver' | 'ease_off' | 'speaker' | 'human_yield' | 'abort' | 'arrived'
  message: string
  altitudeM: number
  closestApproachM: number
  mobSpeedMs: number
  receivedSplDb: number
}

export const MANEUVER_LABELS: Record<DogManeuver, string> = {
  acclimate_hold: 'Acclimate hold',
  outrun_cast: 'Wide outrun cast',
  lift_pause: 'Top-of-outrun lift pause',
  fetch_strays: 'Fetch strays into mob',
  peel_corner: 'Corner peel-and-draw',
  head_breakaway: 'Proactive breakaway intercept',
  flank_wear: 'Flank wearing sweep',
  balance_drive: 'Balanced calm drive',
  gate_post_guard: 'Gate-post wing guard',
  gate_funnel: 'Gate funnel pacing',
  balk_sweep: 'Gate-balk eye-catching sweep',
  lie_down_reward: 'Lie-down compliance pause',
  maternal_pace: 'Maternal pair regroup pause',
  road_intercept: 'Road-hazard flank intercept',
  yield_climb: 'Quiet pressure-release climb',
  settle_hold: 'Calm settle hold',
  human_yield: 'Human / dog safety yield',
  perception_hold: 'Perception hold',
  brace_hold: 'Brace main-flock hold',
  arrived: 'Arrived cleanly',
  abort: 'Safe abort withdrawal',
}

const NOTABLE_MANEUVERS = new Set<DogManeuver>([
  'outrun_cast',
  'lift_pause',
  'fetch_strays',
  'peel_corner',
  'head_breakaway',
  'gate_post_guard',
  'maternal_pace',
  'road_intercept',
  'brace_hold',
])

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

export class FlightRecorder {
  readonly entries: FlightLogEntry[] = []
  private lastPhase: PilotPhase | null = null
  private lastManeuver: DogManeuver | null = null
  private lastEaseOffs = 0
  private lastSpeakerCues = 0
  private lastBraceSwaps = 0
  private recordedOutcome = false

  record(state: SimState, tickSeconds = 1): void {
    const timeS = state.tick * tickSeconds
    const ts = formatClock(timeS)

    const push = (kind: FlightLogEntry['kind'], message: string) => {
      this.entries.push({
        tick: state.tick,
        timestamp: ts,
        phase: state.phase,
        maneuver: state.maneuver,
        kind,
        message,
        altitudeM: Number(state.altitudeM.toFixed(1)),
        closestApproachM: Number(state.closestApproachM.toFixed(1)),
        mobSpeedMs: Number(state.mobSpeedMs.toFixed(2)),
        receivedSplDb: Number(state.receivedSplDb.toFixed(1)),
      })
    }

    if (state.status === 'arrived' && !this.recordedOutcome) {
      this.recordedOutcome = true
      push(
        'arrived',
        `Move finished calmly: ${state.animals.length - state.stragglers}/${state.animals.length} clear of origin block, peak ${state.peakReceivedSplDb.toFixed(1)} dB(A), ${state.easeOffs} ease-off(s).`,
      )
      return
    }

    if (state.status === 'aborted' && !this.recordedOutcome) {
      this.recordedOutcome = true
      push(
        'abort',
        `Aborted (${state.abort?.kind ?? 'manual'}): ${state.abort?.reason ?? 'Stopped safely.'} Initiating quiet withdrawal.`,
      )
      return
    }

    if ((state.braceReliefSwaps ?? 0) > this.lastBraceSwaps) {
      this.lastBraceSwaps = state.braceReliefSwaps ?? 0
      push(
        'maneuver',
        `Brace battery relief swap #${this.lastBraceSwaps}: fresh wingman took rear driver station (${state.batteryPct.toFixed(0)}%) while low-battery unit climbed to reserve standby.`,
      )
    }

    if (state.memory.easeOffs > this.lastEaseOffs) {
      this.lastEaseOffs = state.memory.easeOffs
      push(
        'ease_off',
        `Ease-off #${state.memory.easeOffs}: climbed to ${state.altitudeM.toFixed(0)} m AGL, standoff ${state.standoffM.toFixed(0)} m (peak distress ${state.distress.peak.toFixed(2)}, speed ${state.mobSpeedMs.toFixed(2)} m/s).`,
      )
    }

    if (state.memory.speakerCueCount > this.lastSpeakerCues) {
      this.lastSpeakerCues = state.memory.speakerCueCount
      push(
        'speaker',
        `Soft directional call #${state.memory.speakerCueCount} at ${state.speaker.spl1mDb.toFixed(0)} dB(1m) (${state.receivedSplDb.toFixed(1)} dB(A) received).`,
      )
    }

    if (state.phase !== this.lastPhase) {
      const prev = this.lastPhase
      this.lastPhase = state.phase
      this.lastManeuver = state.maneuver
      if (state.phase === 'human_yield') {
        push('human_yield', `Human, dog or vehicle detected nearby; muted speaker and climbed into quiet hold at ${state.altitudeM.toFixed(0)} m AGL.`)
      }
      else if (prev === null || state.phase === 'drive' || state.phase === 'gate_pace' || state.phase === 'gate_balk_sweep' || state.phase === 'road_guard' || state.phase === 'gather_subgroup' || state.phase === 'head_breakaway' || state.phase === 'soft_backoff' || state.phase === 'hold_settle') {
        push(
          'phase',
          `${MANEUVER_LABELS[state.maneuver]} (${state.altitudeM.toFixed(0)} m AGL, ${state.receivedSplDb.toFixed(1)} dB(A), mob ${state.mobSpeedMs.toFixed(2)} m/s).`,
        )
      }
    }
    else if (state.maneuver !== this.lastManeuver) {
      this.lastManeuver = state.maneuver
      if (NOTABLE_MANEUVERS.has(state.maneuver)) {
        push(
          'maneuver',
          `${MANEUVER_LABELS[state.maneuver]} (${state.altitudeM.toFixed(0)} m AGL, ${state.receivedSplDb.toFixed(1)} dB(A), mob ${state.mobSpeedMs.toFixed(2)} m/s).`,
        )
      }
    }
  }

  /** Count how many times each stockdog maneuver was logged during the move. */
  maneuverCounts(): Partial<Record<DogManeuver, number>> {
    const counts: Partial<Record<DogManeuver, number>> = {}
    for (const e of this.entries)
      counts[e.maneuver] = (counts[e.maneuver] ?? 0) + 1
    return counts
  }

  /** Structured summary of recorded black-box events for audits and dashboards. */
  summaryStats(): {
    totalEvents: number
    easeOffEvents: number
    speakerEvents: number
    humanYieldEvents: number
    peakAltitudeM: number
    minClosestApproachM: number
    peakReceivedSplDb: number
    maneuvers: Partial<Record<DogManeuver, number>>
  } {
    let easeOffEvents = 0
    let speakerEvents = 0
    let humanYieldEvents = 0
    let peakAltitudeM = 0
    let minClosestApproachM = Number.POSITIVE_INFINITY
    let peakReceivedSplDb = 0

    for (const e of this.entries) {
      if (e.kind === 'ease_off')
        easeOffEvents++
      else if (e.kind === 'speaker')
        speakerEvents++
      else if (e.kind === 'human_yield')
        humanYieldEvents++
      if (e.altitudeM > peakAltitudeM)
        peakAltitudeM = e.altitudeM
      if (e.closestApproachM < minClosestApproachM)
        minClosestApproachM = e.closestApproachM
      if (e.receivedSplDb > peakReceivedSplDb)
        peakReceivedSplDb = e.receivedSplDb
    }

    return {
      totalEvents: this.entries.length,
      easeOffEvents,
      speakerEvents,
      humanYieldEvents,
      peakAltitudeM,
      minClosestApproachM: Number.isFinite(minClosestApproachM) ? minClosestApproachM : 0,
      peakReceivedSplDb,
      maneuvers: this.maneuverCounts(),
    }
  }

  /** Render a concise plain-text timeline suitable for CLI or audit logs. */
  formatTimeline(): string {
    return this.entries
      .map(e => `${e.timestamp} [${e.maneuver.padEnd(16)}] ${e.message}`)
      .join('\n')
  }
}
