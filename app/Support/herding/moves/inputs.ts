/** Reading a request's and a row's values into the terms the planner works in, and a mob's drive history. */

import type { EnvelopeContext, GroundCondition, PressureProfile, WeatherConditions } from '../envelope'
import type { HerdPriorKnowledge } from '../environment'
import type { Ring } from '../geometry'

export function herdPriorKnowledgeFromRow(
  herd: {
    observed_flight_zone_m?: number | null
    calm_moves_completed?: number | null
    has_breeding_male?: boolean | null
    pressure_profile?: string | null
  },
  recentMoves?: { peak_altitude_m?: number | null, peak_distress?: number | null, closest_approach_m?: number | null }[],
): HerdPriorKnowledge {
  const observedFlightZoneM = Math.max(0, Number(herd.observed_flight_zone_m ?? 0))
  const calmMovesCompleted = Math.max(0, Number(herd.calm_moves_completed ?? 0))
  const validMoves = (recentMoves ?? []).filter(m => Number(m.peak_altitude_m ?? 0) > 0)
  const preferredMinAltitudeM = validMoves.length > 0
    ? Number((validMoves.reduce((sum, m) => sum + Number(m.peak_altitude_m ?? 0), 0) / validMoves.length * 0.72).toFixed(1))
    : undefined
  const flightyMobDetected = validMoves.some(m => Number(m.peak_distress ?? 0) >= 0.72)
  const defensiveMobDetected = Boolean(herd.has_breeding_male)
  return {
    observedFlightZoneM,
    preferredMinAltitudeM,
    flightyMobDetected,
    defensiveMobDetected,
    calmMovesCompleted,
  }
}

export interface SurveyedGate {
  toFieldId: number
  x: number
  y: number
  widthM?: number
  label?: string
}

export interface HerdWelfareTrend {
  movesAnalysed: number
  abortedCount: number
  avgEaseOffs: number
  avgPeakSplDb: number
  avgStragglerRate: number
  recommendedProfile: PressureProfile | null
  advisory: string
}

const VALID_GROUNDS = new Set<GroundCondition>(['dry', 'wet', 'muddy', 'icy'])

/** Parse optional weather fields from an HTTP request or plain input map. */
export function parseWeatherFromRequest(
  get: (key: string) => unknown,
): WeatherConditions | undefined {
  const optNum = (key: string): number | undefined => {
    const raw = get(key)
    if (raw == null || (typeof raw === 'string' && raw.trim() === ''))
      return undefined
    const v = Number(raw)
    // Preserve NaN for malformed non-empty numeric values so assessPreflightWelfare fails closed instead of silently ignoring them.
    return Number.isFinite(v) ? v : Number.NaN
  }
  const rawGround = get('ground')
  const groundTrimmed = rawGround == null ? '' : String(rawGround).trim().toLowerCase()
  const groundValue: GroundCondition | undefined = groundTrimmed === ''
    ? undefined
    : (VALID_GROUNDS.has(groundTrimmed as GroundCondition)
        ? (groundTrimmed as GroundCondition)
        : (groundTrimmed as GroundCondition))
  const lowRaw = get('low_light')
  const weather: WeatherConditions = {
    temperatureC: optNum('temperature_c'),
    humidityPercent: optNum('humidity_percent'),
    windSpeedMs: optNum('wind_speed_ms'),
    windGustMs: optNum('wind_gust_ms'),
    localHour: optNum('local_hour'),
    ground: groundValue,
    lowLight: lowRaw === true || lowRaw === 'true' || lowRaw === '1' ? true : undefined,
  }
  const hasAny = Object.values(weather).some(v => v !== undefined)
  return hasAny ? weather : undefined
}

/** Parse a stored boundary ring, tolerating the empty and the malformed. */
export function ring(value: unknown): Ring {
  if (!value)
    return []

  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(parsed))
      return []

    return parsed
      .filter((point: unknown) => Array.isArray(point) && point.length >= 2)
      .map((point: unknown[]) => [Number(point[0]), Number(point[1])] as [number, number])
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  }
  catch {
    return []
  }
}

/**
 * Parse hazard exclusion rings from a field's `exclusions` JSON column.
 * Supports both raw ring arrays (`[[[x, y], ...]]`) and labelled entries
 * (`[{ label, kind, ring: [[x, y], ...] }]`).
 */
export function parseExclusions(...values: unknown[]): Ring[] {
  const rings: Ring[] = []
  for (const value of values) {
    if (!value)
      continue
    try {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value
      if (!Array.isArray(parsed))
        continue
      for (const item of parsed) {
        const candidate = (item && typeof item === 'object' && !Array.isArray(item) && 'ring' in item)
          ? ring((item as { ring?: unknown }).ring)
          : ring(item)
        if (candidate.length >= 3)
          rings.push(candidate)
      }
    }
    catch {
      // Malformed exclusion JSON is ignored rather than crashing planning.
    }
  }
  return rings
}

/** Whether every hazard in an `exclusions` column can be read. One that cannot is no reason to drive through it. */
export function exclusionsReadable(value: unknown): boolean {
  if (value === null || value === undefined || value === '')
    return true
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(parsed) && parsed.every((item) => {
      const points = Array.isArray(item) ? item : item?.ring
      return Array.isArray(points) && points.length >= 3 && ring(points).length === points.length
    })
  }
  catch {
    return false
  }
}

/** Parse surveyed gates from a field's `gates` JSON column. */
export function parseGates(value: unknown): SurveyedGate[] {
  if (!value)
    return []

  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(parsed))
      return []

    const gates: SurveyedGate[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object')
        continue
      const rec = item as Record<string, unknown>
      const toFieldId = Number(rec.to_field_id ?? rec.toFieldId ?? 0)
      const x = Number(rec.x)
      const y = Number(rec.y)
      if (!Number.isFinite(toFieldId) || toFieldId <= 0 || !Number.isFinite(x) || !Number.isFinite(y))
        continue
      const widthM = rec.width_m != null || rec.widthM != null ? Number(rec.width_m ?? rec.widthM) : undefined
      gates.push({
        toFieldId,
        x,
        y,
        widthM: widthM != null && Number.isFinite(widthM) && widthM > 0 ? widthM : undefined,
        label: rec.label != null ? String(rec.label) : undefined,
      })
    }
    return gates
  }
  catch {
    return []
  }
}

/** Find a surveyed gate connecting `fromFieldId` and `toFieldId` on either parcel. */
export function findSurveyedGate(
  fromGatesRaw: unknown,
  toGatesRaw: unknown,
  fromFieldId: number,
  toFieldId: number,
): SurveyedGate | null {
  const fromMatch = parseGates(fromGatesRaw).find(g => g.toFieldId === toFieldId)
  if (fromMatch)
    return fromMatch
  const toMatch = parseGates(toGatesRaw).find(g => g.toFieldId === fromFieldId)
  if (toMatch)
    return { ...toMatch, toFieldId }
  return null
}

/** Build the ethological & physiological context for `envelopeFor` from a Herd row. */
export function envelopeContextForHerd(herd: Record<string, unknown> | null | undefined, weather?: WeatherConditions): EnvelopeContext {
  return {
    species: herd?.species ? String(herd.species) : 'cattle',
    hasYoungAtFoot: Boolean(herd?.has_young_at_foot),
    heavilyPregnant: Boolean(herd?.heavily_pregnant),
    lactatingDairy: Boolean(herd?.lactating_dairy),
    birthingActive: Boolean(herd?.birthing_active),
    hasBreedingMale: Boolean(herd?.has_breeding_male),
    droneHabituated: Boolean(herd?.drone_habituated),
    observedFlightZoneM: Number(herd?.observed_flight_zone_m ?? 0) || undefined,
    weather,
  }
}

/**
 * Rolling welfare trend analysis across recent moves for one mob.
 * Automatically advises tightening the pressure profile when repeated moves
 * require high ease-offs or abort.
 */
export function analyseHerdWelfareTrends(
  recentMoves: {
    status: string
    /** null when nobody measured it: such a move does not count towards that average. */
    easeOffs?: number | null
    peakReceivedSplDb?: number | null
    headBefore?: number | null
    stragglers?: number | null
  }[],
  currentProfile: PressureProfile = 'standard',
): HerdWelfareTrend {
  const window = recentMoves
    .filter(m => m.status === 'complete' || m.status === 'aborted')
    .slice(0, 5)

  if (window.length === 0) {
    return {
      movesAnalysed: 0,
      abortedCount: 0,
      avgEaseOffs: 0,
      avgPeakSplDb: 0,
      avgStragglerRate: 0,
      recommendedProfile: null,
      advisory: 'No completed moves recorded for this mob yet.',
    }
  }

  const abortedCount = window.filter(m => m.status === 'aborted').length
  const mean = (readings: (number | null | undefined)[]) => {
    const taken = readings.filter(value => value !== null && value !== undefined)
    return taken.length > 0 ? taken.reduce((sum, value) => sum + value, 0) / taken.length : 0
  }
  const avgEaseOffs = mean(window.map(m => m.easeOffs))
  const avgPeakSplDb = mean(window.map(m => m.peakReceivedSplDb))
  const avgStragglerRate = mean(window.map(m => typeof m.stragglers === 'number' ? m.stragglers / Math.max(m.headBefore ?? 1, 1) : null))

  let recommendedProfile: PressureProfile | null = null
  let advisory = 'Recent moves stayed calm and within the mob welfare envelope.'

  if (abortedCount >= 2 || avgEaseOffs >= 3.5 || (window.length >= 2 && avgPeakSplDb >= 51.5)) {
    const acousticNote = avgPeakSplDb >= 51.5 ? ` and averaged ${avgPeakSplDb.toFixed(1)} dB(A)` : ''
    if (currentProfile === 'calm') {
      recommendedProfile = 'standard'
      advisory = `This mob averaged ${avgEaseOffs.toFixed(1)} ease-offs (${abortedCount} aborted)${acousticNote} across its last ${window.length} moves. Tighten pressure profile from calm to standard.`
    }
    else if (currentProfile === 'standard') {
      recommendedProfile = 'shy'
      advisory = `This mob averaged ${avgEaseOffs.toFixed(1)} ease-offs (${abortedCount} aborted)${acousticNote} across its last ${window.length} moves. Tighten pressure profile from standard to shy.`
    }
    else {
      advisory = `This shy mob averaged ${avgEaseOffs.toFixed(1)} ease-offs (${abortedCount} aborted)${acousticNote} recently. Consider manual droving or shorter blocks.`
    }
  }
  else if (window.length >= 5 && currentProfile === 'shy' && abortedCount === 0 && avgEaseOffs <= 0.4 && avgStragglerRate <= 0.02 && avgPeakSplDb <= 43) {
    recommendedProfile = 'standard'
    advisory = `${window.length} consecutive spotless quiet moves show strong habituation; this mob can safely step from shy to standard.`
  }
  else if (window.length >= 3 && abortedCount === 0 && avgEaseOffs <= 1.0 && avgStragglerRate <= 0.05) {
    advisory = `${window.length} consecutive calm moves with minimal ease-offs; mob shows strong drone habituation.`
  }

  return {
    movesAnalysed: window.length,
    abortedCount,
    avgEaseOffs: Number(avgEaseOffs.toFixed(2)),
    avgPeakSplDb: Number(avgPeakSplDb.toFixed(1)),
    avgStragglerRate: Number(avgStragglerRate.toFixed(3)),
    recommendedProfile,
    advisory,
  }
}

/** How many metres one unit of normalised space is worth. */
export function metresPerUnitFor(fromHectares: number, toHectares: number): number {
  const a = Number.isFinite(Number(fromHectares)) && Number(fromHectares) > 0 ? Number(fromHectares) : 0
  const b = Number.isFinite(Number(toHectares)) && Number(toHectares) > 0 ? Number(toHectares) : 0
  const hectares = Math.max(a + b, 0.5)
  return Math.sqrt(hectares * 10_000)
}
