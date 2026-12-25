import { randomUUID } from 'node:crypto'
import { sqliteWriteOptions } from '@stacksjs/database'
import { REVIEW_BELOW_CONFIDENCE } from './review-threshold'
import { inTransaction } from './transaction'
import { isUtcInstant } from './validation-guards'

const OUTCOMES = ['complete', 'weather_cancelled', 'failed'] as const
const KINDS = ['weed', 'disease', 'pest', 'nutrient', 'moisture', 'compaction', 'wildlife', 'gap', 'livestock', 'fence', 'intruder', 'perimeter'] as const
const SEVERITIES = ['low', 'medium', 'high'] as const
const MAP_FORMATS = ['isoxml', 'shapefile', 'geojson', 'csv'] as const
const OPEN_FLIGHT = ['scheduled', 'flying', 'processing'] as const
const MAX_FINDINGS = 2000
const MAX_ZONES = 200
const HOUR_MS = 3_600_000

export interface FlightResults {
  outcome: typeof OUTCOMES[number]
  flownAt: string
  hectaresCovered: number
  durationMinutes: number
  resolutionCm?: number
  summary?: string
  findings: Array<{
    kind: typeof KINDS[number]
    label: string
    confidence: number
    severity: typeof SEVERITIES[number]
    areaM2: number
    x: number
    y: number
    latitude?: number
    longitude?: number
  }>
  treatmentMap?: {
    product: string
    ratePerHectare: number
    treatedHectares: number
    format: typeof MAP_FORMATS[number]
    zones: Array<{ x: number, y: number, w: number, h: number, rate: number }>
    notes?: string
  }
}

function record(value: unknown, at: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new RangeError(`${at} must be an object.`)
  return value as Record<string, unknown>
}

/** Numbers are read as sent: a missing one is an error, never a zero. */
function number(value: unknown, at: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw new RangeError(`${at} must be a number from ${min} to ${max}.`)
  return value
}

function text(value: unknown, at: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw new RangeError(`${at} must be text of 1 to ${max} characters.`)
  return value.trim()
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], at: string): T {
  if (!allowed.includes(value as T))
    throw new RangeError(`${at} must be one of ${allowed.join(', ')}.`)
  return value as T
}

function list(value: unknown, at: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new RangeError(`${at} must be a list of at most ${max}.`)
  return value
}

const optional = <T>(value: unknown, read: () => T): T | undefined => value === undefined || value === null ? undefined : read()

/** Read an operator's results for one flight, or say which value is wrong. */
export function parseFlightResults(input: unknown, now: Date = new Date()): FlightResults {
  const body = record(input, 'The request body')
  const outcome = oneOf(body.outcome, OUTCOMES, 'outcome')
  const flownAt = body.flown_at
  if (typeof flownAt !== 'string' || !isUtcInstant(flownAt))
    throw new RangeError('flown_at must be a UTC date and time, for example 2026-04-18T06:40:00.000Z.')
  if (Date.parse(flownAt) > now.getTime() + HOUR_MS)
    throw new RangeError('flown_at is in the future.')

  const flown = outcome === 'complete'
  const findings = list(body.findings ?? (flown ? undefined : []), 'findings', MAX_FINDINGS).map((item, i) => {
    const at = `findings[${i}]`
    const finding = record(item, at)
    return {
      kind: oneOf(finding.kind, KINDS, `${at}.kind`),
      label: text(finding.label, `${at}.label`, 160),
      confidence: number(finding.confidence, `${at}.confidence`, 0, 1),
      severity: oneOf(finding.severity, SEVERITIES, `${at}.severity`),
      areaM2: number(finding.area_m2, `${at}.area_m2`, 0, 100_000_000),
      x: number(finding.x, `${at}.x`, 0, 1),
      y: number(finding.y, `${at}.y`, 0, 1),
      latitude: optional(finding.latitude, () => number(finding.latitude, `${at}.latitude`, -90, 90)),
      longitude: optional(finding.longitude, () => number(finding.longitude, `${at}.longitude`, -180, 180)),
    }
  })
  const treatmentMap = optional(body.treatment_map, () => {
    const map = record(body.treatment_map, 'treatment_map')
    return {
      product: text(map.product, 'treatment_map.product', 160),
      ratePerHectare: number(map.rate_per_hectare, 'treatment_map.rate_per_hectare', 0, 100_000),
      treatedHectares: number(map.treated_hectares, 'treatment_map.treated_hectares', 0, 100_000),
      format: oneOf(map.format ?? 'isoxml', MAP_FORMATS, 'treatment_map.format'),
      zones: list(map.zones, 'treatment_map.zones', MAX_ZONES).map((item, i) => {
        const zone = record(item, `treatment_map.zones[${i}]`)
        const read = (key: string, max: number) => number(zone[key], `treatment_map.zones[${i}].${key}`, 0, max)
        return { x: read('x', 1), y: read('y', 1), w: read('w', 1), h: read('h', 1), rate: read('rate', 100_000) }
      }),
      notes: optional(map.notes, () => text(map.notes, 'treatment_map.notes', 600)),
    }
  })
  if (!flown && (findings.length > 0 || treatmentMap))
    throw new RangeError('Only a completed flight can have findings or a treatment map.')

  return {
    outcome,
    flownAt,
    hectaresCovered: flown ? number(body.hectares_covered, 'hectares_covered', 0.01, 100_000) : 0,
    durationMinutes: flown ? number(body.duration_minutes, 'duration_minutes', 0, 1440) : 0,
    resolutionCm: optional(body.resolution_cm, () => number(body.resolution_cm, 'resolution_cm', 0, 1000)),
    summary: optional(body.summary, () => text(body.summary, 'summary', 600)),
    findings,
    treatmentMap,
  }
}

export type RecordedFlight =
  | { ok: true, status: FlightResults['outcome'], findings: number, forReview: number, treatmentMapId: number | null }
  | { ok: false, status: 404 | 409 | 422, message: string }

/** Close a holding's open flight with what it found: the flight, its findings and its map together, or nothing. */
export async function recordFlightResults(farmId: number, missionId: number, results: FlightResults): Promise<RecordedFlight> {
  const insertedHigh: Array<{ id: number, kind: string, severity: string, label: string }> = []
  let resolvedFieldId: number | null = null
  const outcome = await inTransaction(async (trx): Promise<RecordedFlight> => {
    const mission = await trx.selectFrom('missions').select(['id', 'field_id', 'status']).where('id', '=', missionId).where('farm_id', '=', farmId).executeTakeFirst()
    if (!mission)
      return { ok: false, status: 404, message: 'No such flight on this holding.' }
    if (!(OPEN_FLIGHT as readonly string[]).includes(String(mission.status)))
      return { ok: false, status: 409, message: `This flight is already ${String(mission.status).replace('_', ' ')}.` }
    const fieldId = Number(mission.field_id)
    resolvedFieldId = fieldId
    const field = await trx.selectFrom('fields').select(['hectares']).where('id', '=', fieldId).where('farm_id', '=', farmId).executeTakeFirst()
    if (!field)
      return { ok: false, status: 409, message: 'The field of this flight no longer exists.' }
    const fieldHectares = Number(field.hectares)
    if (results.treatmentMap && results.treatmentMap.treatedHectares > fieldHectares)
      return { ok: false, status: 422, message: `treatment_map.treated_hectares is larger than the field (${fieldHectares} ha).` }

    // A survey turns over the headland, so it covers a little more than the field and never a multiple of it.
    const mostHectares = Math.round((fieldHectares * 1.25 + 0.5) * 100) / 100
    if (results.hectaresCovered > mostHectares)
      return { ok: false, status: 422, message: `hectares_covered is far more than the field (${fieldHectares} ha). Send hectares, not square metres or acres.` }

    const nowIso = new Date().toISOString()
    await trx.updateTable('missions').set({
      status: results.outcome,
      flown_at: results.flownAt,
      hectares_covered: results.hectaresCovered,
      duration_minutes: results.durationMinutes,
      ...(results.resolutionCm === undefined ? {} : { resolution_cm: results.resolutionCm }),
      ...(results.summary === undefined ? {} : { summary: results.summary }),
      updated_at: nowIso,
    }).where('id', '=', missionId).where('farm_id', '=', farmId).execute()

    const rows = results.findings.map(finding => ({
      uuid: randomUUID(),
      farm_id: farmId,
      mission_id: missionId,
      field_id: fieldId,
      kind: finding.kind,
      label: finding.label,
      confidence: finding.confidence,
      severity: finding.severity,
      area_m2: finding.areaM2,
      x: finding.x,
      y: finding.y,
      latitude: finding.latitude ?? null,
      longitude: finding.longitude ?? null,
      status: finding.confidence < REVIEW_BELOW_CONFIDENCE ? 'review' as const : 'open' as const,
    }))
    for (let i = 0; i < rows.length; i += 50) {
      const batch = await trx.insertInto('detections')
        .values(rows.slice(i, i + 50).map(row => ({ ...row, created_at: nowIso, updated_at: nowIso })))
        .returning(['id', 'kind', 'severity', 'label', 'status'])
        .execute() as Array<{ id: unknown, kind: unknown, severity: unknown, label: unknown, status: unknown }>
      for (const inserted of batch) {
        if (inserted.severity === 'high' && inserted.status === 'open' && insertedHigh.length < 3)
          insertedHigh.push({ id: Number(inserted.id), kind: String(inserted.kind), severity: String(inserted.severity), label: String(inserted.label) })
      }
    }

    let treatmentMapId: number | null = null
    if (results.treatmentMap) {
      const map = results.treatmentMap
      const values = {
        uuid: randomUUID(),
        farm_id: farmId,
        mission_id: missionId,
        field_id: fieldId,
        product: map.product,
        zones: JSON.stringify(map.zones),
        treated_hectares: map.treatedHectares,
        field_hectares: fieldHectares,
        rate_per_hectare: map.ratePerHectare,
        format: map.format,
        // Ready for the farmer to approve. Nothing is applied from here.
        status: 'ready' as const,
        ...(map.notes === undefined ? {} : { notes: map.notes }),
      }
      const created = await trx.insertInto('treatment_maps').values({ ...values, created_at: nowIso, updated_at: nowIso }).returning(['id']).executeTakeFirst()
      treatmentMapId = Number(created?.id) || null
    }
    return { ok: true, status: results.outcome, findings: rows.length, forReview: rows.filter(row => row.status === 'review').length, treatmentMapId }
  }, sqliteWriteOptions())

  if (outcome.ok && insertedHigh.length > 0) {
    const { notifyHighSeverityFinding } = await import('./notifications/alerts')
    for (const high of insertedHigh) {
      await notifyHighSeverityFinding({
        farmId,
        findingId: high.id,
        fieldId: resolvedFieldId,
        kind: high.kind,
        severity: high.severity,
        label: high.label,
        later: true,
      }).catch(() => {})
    }
  }
  if (outcome.ok) {
    const { buildFlightActivityState, publishLiveActivityUpdate } = await import('./notifications/live-activity')
    const { inBackground } = await import('./background')
    inBackground(`flight live activity #${missionId}`, () => publishLiveActivityUpdate({
      farmId,
      kind: 'flight',
      entityId: String(missionId),
      title: `Flight #${missionId}`,
      href: insertedHigh.length > 0 ? `/dashboard/detections?farm=${farmId}&severity=high` : `/dashboard/flights?farm=${farmId}`,
      state: buildFlightActivityState({
        farmId,
        flightId: missionId,
        fieldName: resolvedFieldId ? `Field #${resolvedFieldId}` : 'Field',
        purposeLabel: 'Drone survey',
        status: outcome.status === 'complete' ? 'complete' : 'failed',
        hectaresCovered: results.hectaresCovered,
        highFindings: insertedHigh.length,
        totalFindings: outcome.findings,
        durationMinutes: results.durationMinutes,
      }),
      event: 'end',
    }))
  }
  return outcome
}
