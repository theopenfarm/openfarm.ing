/**
 * Non-lethal predator deterrence and observation-only human standoff engine.
 *
 * Enforces OpenFarming's non-negotiable legal and ethical boundaries:
 * 1. Humans: strict observation-only standoff (GewO §34a / EASA). Never
 *    pursues, herds, confronts, plays acoustic deterrence at, or aims a
 *    deterrent spotlight into a person's face.
 * 2. Wildlife & predators: strictly non-lethal sensory cues with hard
 *    minimum standoff, closed-loop anti-habituation pattern rotation,
 *    Livestock Guardian Dog exclusion, regional protected-species guardrails,
 *    and wind-aware Nachtruhe neighbour acoustic shaping.
 */
import type { SecurityMessage } from './messages'
import { wallMonth } from '../local-time'
import { renderSecurityMessage, securityMessage } from './messages'

export type DeterrenceSpecies
  = | 'wolf'
    | 'wild_boar'
    | 'fox'
    | 'stray_dog'
    | 'badger'
    | 'corvid_flock'
    | 'raptor'
    | 'human'

export type DeterrentCueKind
  = | 'standoff_observation_only'
    | 'varied_bearing_presence'
    | 'modulated_spotlight_sweep'
    | 'directional_bioacoustic'
    | 'low_freq_rotor_pulse'

export interface DeterrenceHistoryEntry {
  species: DeterrenceSpecies
  cue: DeterrentCueKind
  approachBearingDeg: number
  /** Seconds until target departed; rising values signal habituation. */
  departureSeconds: number
  departed: boolean
}

export interface ProtectedSpeciesRule {
  species: string
  /** If true, active acoustic/spotlight scaring requires explicit written permit. */
  strictlyProtected: boolean
  writtenPermitGranted?: boolean
  breedingSeasonStartMonth?: number
  breedingSeasonEndMonth?: number
}

export interface QuietZoneSector {
  label: string
  /** Bearing from paddock/yard toward neighbouring residence (0..360 deg). */
  bearingDeg: number
  /** Angular half-width to avoid aiming directional speaker into (deg). */
  halfWidthDeg: number
  distanceM: number
}

export interface DeterrencePlanRequest {
  species: DeterrenceSpecies
  /** True when maternity/lambing mode is active (forces quiet cues). */
  quietMaternityMode?: boolean
  /** Local hour 0..23 for Nachtruhe acoustic limits. */
  localHour?: number
  /** Wind bearing (direction wind is blowing TOWARD, deg) and speed m/s. */
  windTowardDeg?: number
  windSpeedMs?: number
  /** Configured human standoff floor from PerimeterZone. */
  humanStandoffM?: number
  humanStandoffAglM?: number
  /** Nearby residential quiet zones for acoustic shaping. */
  quietZones?: readonly QuietZoneSector[]
  /** Regional wildlife protection rules. */
  protectedRules?: readonly ProtectedSpeciesRule[]
  /** Recent deterrence outcomes for anti-habituation rotation. */
  history?: readonly DeterrenceHistoryEntry[]
  /** Month 1..12 on the holding's calendar for breeding-season checks. */
  month?: number
  /** The holding has paused active deterrence with its kill-switch: observe only. */
  activeDeterrencePaused?: boolean
}

export interface DeterrencePlan {
  allowed: boolean
  observationOnly: boolean
  species: DeterrenceSpecies
  selectedCue: DeterrentCueKind
  approachBearingDeg: number
  altitudeAglM: number
  minHorizontalStandoffM: number
  maxSpeakerSplDb: number
  spotlightAllowed: boolean
  pursuitAllowed: false
  clipToPropertyLine: true
  habituationRisk: 'low' | 'elevated' | 'high'
  complianceNotes: string[]
  /** The same notes as key and values, for a page to show in its own language. */
  complianceNoteMessages: SecurityMessage[]
  blockedReason?: string
}

/** The plan's notes in English, beside the messages they are written from. */
function withNotes(notes: SecurityMessage[]): Pick<DeterrencePlan, 'complianceNotes' | 'complianceNoteMessages'> {
  return { complianceNotes: notes.map(note => renderSecurityMessage(note)), complianceNoteMessages: notes }
}

const SPECIES_DEFAULTS: Record<Exclude<DeterrenceSpecies, 'human'>, {
  minStandoffM: number
  altitudeBandM: [number, number]
  cues: DeterrentCueKind[]
  maxSplDb: number
}> = {
  wolf: {
    minStandoffM: 35,
    altitudeBandM: [25, 45],
    cues: ['modulated_spotlight_sweep', 'directional_bioacoustic', 'varied_bearing_presence', 'low_freq_rotor_pulse'],
    maxSplDb: 68,
  },
  wild_boar: {
    minStandoffM: 25,
    altitudeBandM: [20, 38],
    cues: ['directional_bioacoustic', 'modulated_spotlight_sweep', 'low_freq_rotor_pulse', 'varied_bearing_presence'],
    maxSplDb: 72,
  },
  fox: {
    minStandoffM: 22,
    altitudeBandM: [18, 32],
    cues: ['modulated_spotlight_sweep', 'varied_bearing_presence', 'directional_bioacoustic'],
    maxSplDb: 64,
  },
  stray_dog: {
    minStandoffM: 30,
    altitudeBandM: [24, 40],
    cues: ['varied_bearing_presence', 'modulated_spotlight_sweep', 'directional_bioacoustic'],
    maxSplDb: 65,
  },
  badger: {
    minStandoffM: 22,
    altitudeBandM: [18, 32],
    cues: ['modulated_spotlight_sweep', 'varied_bearing_presence'],
    maxSplDb: 60,
  },
  corvid_flock: {
    minStandoffM: 25,
    altitudeBandM: [22, 42],
    cues: ['varied_bearing_presence', 'directional_bioacoustic', 'low_freq_rotor_pulse'],
    maxSplDb: 66,
  },
  raptor: {
    minStandoffM: 45,
    altitudeBandM: [40, 65],
    cues: ['standoff_observation_only'],
    maxSplDb: 0,
  },
}

function angularDistanceDeg(a: number, b: number): number {
  const diff = Math.abs(((a - b + 540) % 360) - 180)
  return diff
}

function isMonthInSeason(month: number, start?: number, end?: number): boolean {
  if (!start || !end)
    return false
  if (start <= end)
    return month >= start && month <= end
  return month >= start || month <= end
}

/**
 * Plan a strictly non-lethal, legally compliant response for a verified
 * human intruder (observation standoff only) or wildlife/predator approach.
 */
export function planNonLethalResponse(request: DeterrencePlanRequest): DeterrencePlan {
  const complianceNotes: SecurityMessage[] = []

  // Hard invariant: humans are NEVER deterred, pursued, or illuminated directly.
  if (request.species === 'human') {
    const minStandoff = Math.max(30, Number(request.humanStandoffM ?? 30))
    const altitudeAglM = Math.min(120, Math.max(35, Number(request.humanStandoffAglM ?? 35)))
    complianceNotes.push(securityMessage('noteHumanStandoff'))
    return {
      allowed: true,
      observationOnly: true,
      species: 'human',
      selectedCue: 'standoff_observation_only',
      approachBearingDeg: 0,
      altitudeAglM,
      minHorizontalStandoffM: minStandoff,
      maxSpeakerSplDb: 0,
      spotlightAllowed: false,
      pursuitAllowed: false,
      clipToPropertyLine: true,
      habituationRisk: 'low',
      ...withNotes(complianceNotes),
    }
  }

  const profile = SPECIES_DEFAULTS[request.species]
  const month = request.month ?? wallMonth(new Date())

  // Regional protected-species and breeding-season guardrails.
  const matchedRule = (request.protectedRules ?? []).find(
    rule => rule.species.trim().toLowerCase() === request.species,
  )
  if (request.activeDeterrencePaused) {
    return {
      allowed: false,
      observationOnly: true,
      species: request.species,
      selectedCue: 'standoff_observation_only',
      approachBearingDeg: 0,
      altitudeAglM: profile.altitudeBandM[1],
      minHorizontalStandoffM: profile.minStandoffM,
      maxSpeakerSplDb: 0,
      spotlightAllowed: false,
      pursuitAllowed: false,
      clipToPropertyLine: true,
      habituationRisk: 'low',
      ...withNotes([securityMessage('notePaused')]),
      blockedReason: 'Active deterrence paused by the holding kill-switch.',
    }
  }

  if (request.species === 'raptor') {
    complianceNotes.push(securityMessage('noteRaptor'))
    return {
      allowed: true,
      observationOnly: true,
      species: request.species,
      selectedCue: 'standoff_observation_only',
      approachBearingDeg: 0,
      altitudeAglM: profile.altitudeBandM[0],
      minHorizontalStandoffM: profile.minStandoffM,
      maxSpeakerSplDb: 0,
      spotlightAllowed: false,
      pursuitAllowed: false,
      clipToPropertyLine: true,
      habituationRisk: 'low',
      ...withNotes(complianceNotes),
    }
  }

  const isDefaultStrictlyProtected = request.species === 'wolf'
  const strictlyProtected = matchedRule ? matchedRule.strictlyProtected : isDefaultStrictlyProtected
  if (strictlyProtected && !matchedRule?.writtenPermitGranted) {
    return {
      allowed: false,
      observationOnly: true,
      species: request.species,
      selectedCue: 'standoff_observation_only',
      approachBearingDeg: 0,
      altitudeAglM: profile.altitudeBandM[1],
      minHorizontalStandoffM: profile.minStandoffM + 10,
      maxSpeakerSplDb: 0,
      spotlightAllowed: false,
      pursuitAllowed: false,
      clipToPropertyLine: true,
      habituationRisk: 'low',
      ...withNotes([securityMessage('noteProtectedSpecies', { species: { enum: 'securitySubject', value: request.species } })]),
      blockedReason: `Active scaring of strictly protected species (${request.species}) is prohibited under BNatSchG §44 without written regional permission.`,
    }
  }

  if (matchedRule && isMonthInSeason(month, matchedRule.breedingSeasonStartMonth, matchedRule.breedingSeasonEndMonth)) {
    return {
      allowed: false,
      observationOnly: true,
      species: request.species,
      selectedCue: 'standoff_observation_only',
      approachBearingDeg: 0,
      altitudeAglM: profile.altitudeBandM[1],
      minHorizontalStandoffM: profile.minStandoffM + 10,
      maxSpeakerSplDb: 0,
      spotlightAllowed: false,
      pursuitAllowed: false,
      clipToPropertyLine: true,
      habituationRisk: 'low',
      ...withNotes([securityMessage('noteBreedingSeason', { species: { enum: 'securitySubject', value: request.species } })]),
      blockedReason: `Breeding-season window active for ${request.species}.`,
    }
  }

  const quietHours = request.localHour != null && (request.localHour >= 22 || request.localHour < 6)
  let candidateCues = [...profile.cues]
  if (request.quietMaternityMode) {
    candidateCues = candidateCues.filter(c => c !== 'directional_bioacoustic' && c !== 'low_freq_rotor_pulse')
    if (candidateCues.length === 0)
      candidateCues = ['varied_bearing_presence']
    complianceNotes.push(securityMessage('noteLambingQuiet'))
  }

  // Anti-habituation scoring from prior deterrence history.
  const speciesHistory = (request.history ?? []).filter(h => h.species === request.species)
  const recentThree = speciesHistory.slice(0, 3)
  const avgDeparture = recentThree.length > 0
    ? recentThree.reduce((sum, item) => sum + item.departureSeconds, 0) / recentThree.length
    : 0
  const failedRecent = recentThree.filter(h => !h.departed).length
  const habituationRisk: DeterrencePlan['habituationRisk'] = failedRecent >= 2 || avgDeparture > 45
    ? 'high'
    : failedRecent >= 1 || avgDeparture > 25
      ? 'elevated'
      : 'low'

  const lastCue = speciesHistory[0]?.cue
  const cueCounts = new Map<DeterrentCueKind, number>()
  for (const entry of speciesHistory.slice(0, 8))
    cueCounts.set(entry.cue, (cueCounts.get(entry.cue) ?? 0) + (entry.departed ? 1 : 3))

  candidateCues.sort((a, b) => {
    const repeatPenaltyA = a === lastCue ? 5 : 0
    const repeatPenaltyB = b === lastCue ? 5 : 0
    return (repeatPenaltyA + (cueCounts.get(a) ?? 0)) - (repeatPenaltyB + (cueCounts.get(b) ?? 0))
  })
  let selectedCue = candidateCues[0]!

  // Choose an approach bearing that avoids repeating the last bearing AND avoids
  // projecting sound toward mapped neighbour quiet zones (especially downwind).
  const candidateBearings = [30, 90, 150, 210, 270, 330]
  const lastBearing = speciesHistory[0]?.approachBearingDeg
  const quietZones = request.quietZones ?? []
  let bestBearing = 90
  let bestScore = Number.POSITIVE_INFINITY

  for (const bearing of candidateBearings) {
    let score = 0
    if (lastBearing != null && angularDistanceDeg(bearing, lastBearing) < 55)
      score += 10
    for (const qz of quietZones) {
      if (angularDistanceDeg(bearing, qz.bearingDeg) <= qz.halfWidthDeg + 10)
        score += 30
      // Extra penalty when wind blows acoustic energy straight toward a neighbour.
      if ((request.windSpeedMs ?? 0) >= 3 && request.windTowardDeg != null
        && angularDistanceDeg(request.windTowardDeg, qz.bearingDeg) <= qz.halfWidthDeg + 15) {
        score += 15
      }
    }
    if (score < bestScore) {
      bestScore = score
      bestBearing = bearing
    }
  }

  let maxSpeakerSplDb = selectedCue === 'directional_bioacoustic' ? profile.maxSplDb : 0
  if (quietHours && maxSpeakerSplDb > 0) {
    const aimsNearNeighbour = quietZones.some(
      qz => qz.distanceM < 450 && angularDistanceDeg(bestBearing, qz.bearingDeg) <= qz.halfWidthDeg + 20,
    )
    if (aimsNearNeighbour) {
      maxSpeakerSplDb = 0
      selectedCue = candidateCues.find(c => c !== 'directional_bioacoustic') ?? 'modulated_spotlight_sweep'
      complianceNotes.push(securityMessage('noteNachtruheMuted'))
    }
    else {
      maxSpeakerSplDb = Math.min(maxSpeakerSplDb, 58)
      complianceNotes.push(securityMessage('noteNachtruheCapped'))
    }
  }

  const [minAlt, maxAlt] = profile.altitudeBandM
  const altStep = (speciesHistory.length % 3) * Math.round((maxAlt - minAlt) / 3)
  const altitudeAglM = Math.min(120, Math.min(maxAlt, minAlt + altStep))

  complianceNotes.push(securityMessage('noteStandoffFloor', { metres: profile.minStandoffM }))

  return {
    allowed: true,
    observationOnly: false,
    species: request.species,
    selectedCue,
    approachBearingDeg: bestBearing,
    altitudeAglM,
    minHorizontalStandoffM: profile.minStandoffM,
    maxSpeakerSplDb,
    spotlightAllowed: selectedCue === 'modulated_spotlight_sweep' || !request.quietMaternityMode,
    pursuitAllowed: false,
    clipToPropertyLine: true,
    habituationRisk,
    ...withNotes(complianceNotes),
  }
}
