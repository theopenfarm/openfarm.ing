import { log } from '@stacksjs/logging'
/** Reading moves back: lists, exports, the preview and the audit record. */

import type { Ring } from '../geometry'
import type { FarmScope } from './scope'
import Field from '../../../Models/Field'
import Herd from '../../../Models/Herd'
import HerdMove from '../../../Models/HerdMove'
import { scoreMoveOutcome } from '../welfare-report'
import { escapeMarkup } from '../../markup'
import { normaliseFarmIds } from './scope'
import { ring } from './inputs'
import { geoExportable, moveGeoPath, moveRoute } from './route'
import { expireStaleMoves } from './lapse'

/**
 * The moves across owned holding(s), newest first, with the blocks resolved to
 * names and the full welfare envelope and acoustic/flight outcome attached.
 */
/**
 * Render a lightweight inline SVG preview of a planned farm move corridor,
 * gate point, and exclusion polygons for the dashboard authorisation card.
 */
export function renderMovePreviewSvg(
  rawCorridor: unknown,
  rawExclusions: unknown,
  fromName: string,
  toName: string,
): string {
  let pts: [number, number][] = [[0.22, 0.5], [0.5, 0.5], [0.78, 0.5]]
  let gate: { x: number, y: number } | null = { x: 0.5, y: 0.5 }
  let excl: Ring[] = []
  try {
    const parsed = typeof rawCorridor === 'string' && rawCorridor ? JSON.parse(rawCorridor) : null
    if (Array.isArray(parsed?.points) && parsed.points.length >= 2)
      pts = parsed.points
    if (parsed?.gate && typeof parsed.gate.x === 'number' && typeof parsed.gate.y === 'number')
      gate = parsed.gate
  }
  catch {
    log.warn('[herding] a stored corridor could not be read; the plan is drawn without it')
  }
  try {
    const parsed = typeof rawExclusions === 'string' && rawExclusions ? JSON.parse(rawExclusions) : null
    if (Array.isArray(parsed))
      excl = parsed
  }
  catch {
    log.error('[herding] stored no-fly rings could not be read; the plan is drawn without them')
  }

  const w = 320
  const h = 96
  const xOf = (x: number) => (14 + Math.max(0, Math.min(1, x)) * (w - 28)).toFixed(1)
  const yOf = (y: number) => (14 + Math.max(0, Math.min(1, y)) * (h - 28)).toFixed(1)
  const line = pts.map(([x, y]) => `${xOf(x)},${yOf(y)}`).join(' ')
  const exclPolys = excl
    .filter(ring => Array.isArray(ring) && ring.length >= 3)
    .map(ring => `<polygon class="td-zone" points="${ring.map(([x, y]) => `${xOf(x)},${yOf(y)}`).join(' ')}"/>`)
    .join('')
  const label = `${fromName || 'Origin'} to ${toName || 'Destination'}`

  return [
    `<svg class="mt-2.5 max-w-[360px] tech-diagram" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeMarkup(label)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(label)}</title>`,
    `<rect class="td-map-plate" x="2" y="2" width="${w - 4}" height="${h - 4}" rx="6"/>`,
    exclPolys,
    `<polyline points="${line}" fill="none" class="td-flight"/>`,
    `<circle class="td-waypoint" cx="${xOf(pts[0]![0])}" cy="${yOf(pts[0]![1])}" r="3.5"/>`,
    `<circle class="td-waypoint" cx="${xOf(pts[pts.length - 1]![0])}" cy="${yOf(pts[pts.length - 1]![1])}" r="3.5"/>`,
    gate ? `<circle class="td-drone" cx="${xOf(gate.x)}" cy="${yOf(gate.y)}" r="4.2"/>` : '',
    `<text class="td-label-muted" x="14" y="${h - 6}">${escapeMarkup(fromName || 'From')}</text>`,
    `<text class="td-label-muted" x="${w - 14}" y="${h - 6}" text-anchor="end">${escapeMarkup(toName || 'To')}</text>`,
    '</svg>',
  ].join('')
}

/**
 * What was measured on a drive. null is "nobody measured it": a stopped drive
 * keeps only the readings that were sent, and one that never flew has none,
 * though its row starts out with zeros and a full battery.
 */
function measuredOutcome(move: Record<string, unknown>) {
  const flown = ['flying', 'complete', 'aborted'].includes(String(move.status))
  const reading = (value: unknown): number | null => flown && value !== null && value !== undefined ? Number(value) : null
  return {
    peakMobSpeedMs: reading(move.peak_mob_speed_ms),
    driveMinutes: reading(move.drive_minutes),
    closestApproachM: reading(move.closest_approach_m),
    peakAltitudeM: reading(move.peak_altitude_m),
    peakDistress: reading(move.peak_distress),
    peakReceivedSplDb: reading(move.peak_received_spl_db),
    easeOffs: reading(move.ease_offs),
    speakerCues: reading(move.speaker_cues),
    observedFlightZoneM: reading(move.observed_flight_zone_m),
    headBefore: move.head_before === null || move.head_before === undefined ? null : Number(move.head_before),
    headAfter: reading(move.head_after),
    stragglers: reading(move.head_stragglers),
    batteryEndPct: reading(move.battery_end_pct),
    reliefSwaps: reading(move.relief_swaps),
  }
}

const EXPORT_PAGE = 500

/** Every move on the holding, newest first, read a page at a time: for exports, which must be complete. */
export async function everyMoveFor(farmScope: FarmScope, now = new Date()): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let beforeId: number | undefined
  for (;;) {
    const page = await movesFor(farmScope, now, EXPORT_PAGE, beforeId)
    rows.push(...page)
    if (page.length < EXPORT_PAGE)
      return rows
    beforeId = Number(page[page.length - 1]!.id)
  }
}

/**
 * Every move row on one holding, newest first, read a page at a time and left
 * as stored. The pasture register reads this: it needs the dates and field ids
 * as recorded, not the dashboard's rendering of them, and it must list every
 * move the holding has made, however many.
 */
export async function everyMoveRowFor(farmId: number): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let beforeId: number | undefined
  for (;;) {
    let query = HerdMove.where('farm_id', farmId)
    if (beforeId !== undefined)
      query = query.where('id', '<', beforeId)
    const page = await query.orderByDesc('id').limit(EXPORT_PAGE).get() as any[]
    rows.push(...page)
    if (page.length < EXPORT_PAGE)
      return rows
    beforeId = Number(page[page.length - 1]!.id)
  }
}

/**
 * The holding's moves, newest first and bounded; `beforeId` reads the page
 * after one that ended at that id.
 */
export async function movesFor(farmScope: FarmScope, now = new Date(), limit = 200, beforeId?: number): Promise<Record<string, unknown>[]> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return []

  await expireStaleMoves(farmIds, now)

  const cappedLimit = Math.min(10_000, Math.max(1, Math.floor(Number(limit) || 200)))
  let query = HerdMove.whereIn('farm_id', farmIds)
  if (beforeId !== undefined)
    query = query.where('id', '<', beforeId)
  const moves = await query.orderByDesc('id').limit(cappedLimit).get() as any[]
  if (moves.length === 0)
    return []

  const fields = await Field.whereIn('farm_id', farmIds).get() as any[]
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))
  const fieldsById = new Map(fields.map(field => [Number(field.id), field]))

  const herds = await Herd.whereIn('farm_id', farmIds).get() as any[]
  const mobs = new Map(herds.map(herd => [Number(herd.id), String(herd.name ?? '')]))
  const mobMeta = new Map(herds.map(herd => [Number(herd.id), {
    species: String(herd.species ?? 'cattle'),
    profile: String(herd.pressure_profile ?? 'standard'),
    head: Number(herd.head_count ?? 40),
  }]))

  const parseBreakdown = (raw: unknown): Record<string, number> | null => {
    if (!raw || typeof raw !== 'string')
      return null
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 ? parsed : null
    }
    catch {
      return null
    }
  }

  return moves.map((move) => {
    const meta = mobMeta.get(Number(move.herd_id))
    return {
      id: Number(move.id),
      herdId: Number(move.herd_id),
      herd: mobs.get(Number(move.herd_id)) ?? '',
      species: meta?.species ?? 'cattle',
      profile: meta?.profile ?? 'standard',
      head: Number(move.head_before ?? meta?.head ?? 0),
      fleetMode: String(move.fleet_mode ?? 'single') === 'brace' ? 'brace' : 'single',
      from: names.get(Number(move.from_field_id)) ?? '',
      to: names.get(Number(move.to_field_id)) ?? '',
      toFieldId: Number(move.to_field_id),
      previewSvg: renderMovePreviewSvg(
        move.corridor,
        move.exclusions,
        names.get(Number(move.from_field_id)) ?? '',
        names.get(Number(move.to_field_id)) ?? '',
      ),
      reason: String(move.reason ?? ''),
      status: String(move.status ?? ''),
      summary: String(move.summary ?? ''),
      route: moveRoute(move.corridor),
      geoExportable: geoExportable(move.corridor, fieldsById),
      abortReason: String(move.abort_reason ?? ''),
      stockmanshipScore: move.status === 'complete' && move.score_breakdown ? move.stockmanship_score : null,
      scoreBreakdown: parseBreakdown(move.score_breakdown) ?? null,
      envelope: {
        minStandoffM: Number(move.min_standoff_m ?? 0),
        maxMobSpeedMs: Number(move.max_mob_speed_ms ?? 0),
        maxDriveMinutes: Number(move.max_drive_minutes ?? 0),
        restAfterMinutes: Number(move.rest_after_minutes ?? 0),
        minAltitudeM: Number(move.min_altitude_m ?? 0),
        maxAltitudeM: Number(move.max_altitude_m ?? 0),
        maxDistressRatio: Number(move.max_distress_ratio ?? 0),
        maxReceivedSplDb: Number(move.max_received_spl_db ?? 0),
        maxDroneSpeedMs: Number(move.max_drone_speed_ms ?? 0),
        maxEaseOffs: Number(move.max_ease_offs ?? 0),
      },
      outcome: measuredOutcome(move),
      authorisedAt: String(move.authorised_at ?? ''),
      expiresAt: String(move.expires_at ?? ''),
      startedAt: String(move.started_at ?? ''),
      completedAt: String(move.completed_at ?? ''),
    }
  })
}

/**
 * Build a regulator-ready TierSchG §3 compliance audit bundle for a single
 * farm-scoped move row.
 */
export async function auditMoveRecord(
  farmScope: FarmScope,
  moveId: number,
): Promise<{ ok: true, farmId: number, audit: Record<string, unknown> } | { ok: false, status: number, error: string }> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const herd = await Herd.where('id', Number(move.herd_id)).first() as any
  const fromField = await Field.where('id', Number(move.from_field_id)).first() as any
  const toField = await Field.where('id', Number(move.to_field_id)).first() as any

  // Where the route lies on the ground, when its blocks were surveyed.
  const geo = await moveGeoPath(move)

  const envelope = {
    minStandoffM: Number(move.min_standoff_m ?? 25),
    maxMobSpeedMs: Number(move.max_mob_speed_ms ?? 1.6),
    maxDriveMinutes: Number(move.max_drive_minutes ?? 20),
    restAfterMinutes: Number(move.rest_after_minutes ?? 120),
    minAltitudeM: Number(move.min_altitude_m ?? 20),
    maxAltitudeM: Number(move.max_altitude_m ?? 110),
    maxDistressRatio: Number(move.max_distress_ratio ?? 0.08),
    maxReceivedSplDb: Number(move.max_received_spl_db ?? 52),
    maxDroneSpeedMs: Number(move.max_drone_speed_ms ?? 1.6),
    maxEaseOffs: Number(move.max_ease_offs ?? 5),
  }

  const scored = move.status === 'complete' && move.score_breakdown && move.stockmanship_score != null ? scoreMoveOutcome({
    status: String(move.status ?? ''),
    headBefore: Number(move.head_before ?? herd?.head_count ?? 1),
    headAfter: Number(move.head_after ?? 0),
    stragglers: Number(move.head_stragglers ?? 0),
    closestApproachM: Number(move.closest_approach_m ?? 0),
    peakMobSpeedMs: Number(move.peak_mob_speed_ms ?? 0),
    peakReceivedSplDb: Number(move.peak_received_spl_db ?? 0),
    peakAltitudeM: Number(move.peak_altitude_m ?? 0),
    peakDistress: Number(move.peak_distress ?? 0),
    easeOffs: Number(move.ease_offs ?? 0),
    driveMinutes: Number(move.drive_minutes ?? 0),
    envelope,
  }) : null

  let corridorPoints: [number, number][] = []
  let exclusionRings: Ring[] = []
  try {
    const parsedCorridor = typeof move.corridor === 'string' && move.corridor ? JSON.parse(move.corridor) : null
    if (Array.isArray(parsedCorridor?.points))
      corridorPoints = parsedCorridor.points
  }
  catch {
    log.warn(`[herding] the corridor of move ${move.id} could not be read`)
  }
  try {
    const parsedExclusions = typeof move.exclusions === 'string' && move.exclusions ? JSON.parse(move.exclusions) : null
    if (Array.isArray(parsedExclusions))
      exclusionRings = parsedExclusions
  }
  catch {
    log.error(`[herding] the no-fly rings of move ${move.id} could not be read`)
  }

  return {
    ok: true, farmId: Number(move.farm_id),
    audit: {
      schema: 'openfarming.herding.move-audit.v1',
      moveId: Number(move.id),
      status: String(move.status ?? ''),
      reason: String(move.reason ?? ''),
      fleetMode: String(move.fleet_mode ?? 'single'),
      herd: {
        id: Number(move.herd_id),
        name: String(herd?.name ?? ''),
        species: String(herd?.species ?? 'cattle'),
        profile: String(herd?.pressure_profile ?? 'standard'),
      },
      route: {
        from: String(fromField?.name ?? ''),
        to: String(toField?.name ?? ''),
        corridorPoints,
        exclusions: exclusionRings,
        geo,
      },
      authorisation: {
        authorisedBy: move.authorised_by ? Number(move.authorised_by) : null,
        authorisedAt: String(move.authorised_at ?? ''),
        expiresAt: String(move.expires_at ?? ''),
        startedAt: String(move.started_at ?? ''),
        completedAt: String(move.completed_at ?? ''),
      },
      tierSchGCompliant: scored?.tierSchGCompliant ?? null,
      stockmanshipScore: scored ? Number(move.stockmanship_score) : null,
      scoreBreakdown: scored?.scoreBreakdown ?? null,
      acousticHeadroomDb: scored?.acousticHeadroomDb ?? null,
      envelope,
      outcome: { ...measuredOutcome(move), abortReason: String(move.abort_reason ?? '') },
      complianceChecks: scored?.checks ?? null,
      summary: String(move.summary ?? ''),
    },
  }
}
