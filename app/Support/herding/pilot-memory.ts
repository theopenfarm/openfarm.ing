/** The memory a drive starts with, and the working style each kind of stock calls for. */

import type { Envelope, LivestockSpecies } from './envelope'
import type { HerdPriorKnowledge } from './environment'
import type { DogStyleProfile, PilotMemory } from './pilot-types'
import { clamp, vec } from './geometry'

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
