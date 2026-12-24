/** When the speaker may give a cue, and how loud. */

import type { DistressReading } from './distress'
import type { Envelope } from './envelope'
import type { Vec } from './geometry'
import type { PilotCommand, PilotMemory, PilotView, SpeakerCommand } from './pilot-types'
import { distanceCompensatedSpeakerSplDb, isQuietHours, receivedSplDb } from './acoustics'
import { clamp, length } from './geometry'
import * as dmath from './detmath'

/** What the speaker decision needs to know about this tick. */
export interface SpeakerSituation {
  view: PilotView
  envelope: Envelope
  distress: DistressReading
  dt: number
  easing: boolean
  arrived: boolean
  abort: PilotCommand['abort']
  moveTo: Vec
  nextAltitudeM: number
  nearestAnimalPos: Vec
  closestApproachM: number
  accelMs2: number
  jerkMs3: number
  corridorProgressMs: number
  effectiveMaxWalkMs: number
}

/** Distance-compensated minimal-cue directional speaker with cue-fatigue cutoff. Keeps its own timers in `memory`. */
export function speakerCue(situation: SpeakerSituation, memory: PilotMemory): SpeakerCommand {
  const { view, envelope, distress, dt, easing, arrived, abort, moveTo, nextAltitudeM, nearestAnimalPos, closestApproachM, accelMs2, jerkMs3, corridorProgressMs, effectiveMaxWalkMs } = situation
  const { metresPerUnit } = view
  let speaker: SpeakerCommand = { active: false, spl1mDb: 0, cue: 'none' }
  const quietNight = isQuietHours(view.localHour)
  const speakerPermitted = envelope.allowSpeaker
    && !quietNight
    && !memory.speakerFatigued
    && (memory.phase === 'drive' || memory.phase === 'probe' || memory.phase === 'gate_balk_sweep')
    && !easing
    && distress.peak < 0.30
    && distress.frozenIndices.length === 0
    && !arrived
    && !abort

  const rotorOnlySplDb = receivedSplDb(
    moveTo,
    nextAltitudeM,
    nearestAnimalPos,
    metresPerUnit,
    {
      horizontalVelMs: memory.velocityMs,
      verticalVelMs: memory.verticalVelMs,
      accelMs2,
      jerkMs3,
      windMs: view.windMs,
      surface: view.surface,
    },
  )

  const speakerSurfaceOffsetDb = view.surface === 'concrete' ? 1.0 : view.surface === 'soil' ? 0.25 : 0
  let speakerWindOffsetDb = 0
  if (view.windMs && nearestAnimalPos) {
    const dx = nearestAnimalPos.x - moveTo.x
    const dy = nearestAnimalPos.y - moveTo.y
    const gLen = dmath.hypot(dx, dy)
    if (gLen > 1e-6) {
      const towardMs = (view.windMs.x * dx + view.windMs.y * dy) / gLen
      speakerWindOffsetDb = clamp(towardMs * 0.75, -3.5, 5.5) * 0.8
    }
  }
  const speakerPropOffsetDb = speakerWindOffsetDb + speakerSurfaceOffsetDb

  const quietSpeakerMaxDb = envelope.maxReceivedSplDb - 6.3
  if (!speakerPermitted) {
    memory.speakerActiveSeconds = 0
    memory.speakerCooldownSeconds += dt
  }
  else if (memory.speakerActiveSeconds > 0) {
    memory.speakerActiveSeconds = Math.max(0, memory.speakerActiveSeconds - dt)
    const compensatedSpl = distanceCompensatedSpeakerSplDb(
      closestApproachM,
      rotorOnlySplDb,
      quietSpeakerMaxDb,
      40,
      speakerPropOffsetDb,
    )
    if (compensatedSpl > 0)
      speaker = { active: true, spl1mDb: compensatedSpl, cue: 'soft_call' }

    if (memory.speakerActiveSeconds === 0) {
      memory.speakerCooldownSeconds = 0
      if (corridorProgressMs < 0.15) {
        memory.unansweredSpeakerCues++
        if (memory.unansweredSpeakerCues >= 3)
          memory.speakerFatigued = true
      }
      else {
        memory.unansweredSpeakerCues = 0
      }
    }
  }
  else {
    memory.speakerCooldownSeconds += dt
    if (
      memory.speakerCooldownSeconds >= 16
      && corridorProgressMs < effectiveMaxWalkMs * 0.25
      && view.mobSpeedMs < effectiveMaxWalkMs * 0.30
    ) {
      const compensatedSpl = distanceCompensatedSpeakerSplDb(
        closestApproachM,
        rotorOnlySplDb,
        quietSpeakerMaxDb,
        40,
        speakerPropOffsetDb,
      )
      if (compensatedSpl > 0) {
        memory.speakerActiveSeconds = 2.0
        memory.speakerCooldownSeconds = 0
        memory.speakerCueCount++
        speaker = { active: true, spl1mDb: compensatedSpl, cue: 'soft_call' }
      }
    }
  }

  return speaker
}
