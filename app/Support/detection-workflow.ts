import type { DetectionFilter } from './detection-list'
import type { HoldingReach } from './holding-request'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { inBackground } from './background'
import { holdingId } from './farmer-ownership'
import { reachCovers } from './holding-request'
import { markFindingNotificationsReadForHolding } from './notifications/inbox'

export function detectionStatus(intent: string) {
  if (intent === 'treated') return 'treated'
  if (intent === 'dismiss' || intent === 'dismissed') return 'dismissed'
  if (intent === 'open' || intent === 'reopen') return 'open'
  // A person looked at a finding the model was unsure of, and it is there.
  if (intent === 'confirm' || intent === 'confirmed') return 'confirmed'
  return null
}

/**
 * A detection as the phone and desktop apps read it. They know three states, so
 * one that still needs a decision is sent as open, and `needsReview` says the
 * model was unsure and nobody has confirmed it yet.
 */
export function nativeDetection<T extends { status: string }>(detection: T): T & { needsReview: boolean } {
  const closed = detection.status === 'treated' || detection.status === 'dismissed'
  return { ...detection, status: closed ? detection.status : 'open', needsReview: detection.status === 'review' }
}

export function detectionIds(values: unknown[]) {
  const ids = new Set<number>()
  for (const value of values) {
    const id = holdingId(value)
    if (id == null)
      return []
    ids.add(id)
    if (ids.size > 100)
      return []
  }
  return [...ids]
}

/** Set the status of the detections `reach` covers; the rest are skipped, not changed. */
export async function updateDetections(reach: readonly HoldingReach[], ids: number[], status: NonNullable<ReturnType<typeof detectionStatus>>) {
  if (!reach.length || !ids.length)
    return { updated: 0, skipped: ids.length, matched: 0 }
  const resolvedByFarm = new Map<number, number[]>()
  const outcome = await db.transaction(async () => {
    const found = await db.selectFrom('detections').select(['id', 'status', 'field_id', 'farm_id'])
      .where('farm_id', 'in', reach.map(holding => holding.id)).where('id', 'in', ids).execute()
    const rows = found.filter(row => reachCovers(reach, Number(row.farm_id), row.field_id === null ? null : Number(row.field_id)))
    const changingRows = rows.filter(row => row.status !== status)
    const changes = changingRows.map(row => Number(row.id))
    const updated = changes.length ? await db.updateTable('detections').set({ status }).where('id', 'in', changes).returning(['id']).execute() : []
    if (status === 'treated' || status === 'dismissed') {
      for (const row of changingRows) {
        const fid = Number(row.farm_id)
        const list = resolvedByFarm.get(fid) ?? []
        list.push(Number(row.id))
        resolvedByFarm.set(fid, list)
      }
    }
    return { updated: updated.length, skipped: ids.length - updated.length, matched: rows.length }
  }, sqliteWriteOptions())
  if (resolvedByFarm.size > 0) {
    for (const [farmId, resolvedIds] of resolvedByFarm)
      inBackground(`auto-read finding notifications farm ${farmId}`, () => markFindingNotificationsReadForHolding(farmId, resolvedIds))
  }
  return outcome
}

/** Rows per statement, well under SQLite's bound-variable limit. */
const UPDATE_CHUNK = 400

/**
 * Close every open detection within reach on one holding, up to and including
 * `throughId`: the newest one the person was shown. One found by a flight that
 * lands while they are confirming stays open, because nobody has looked at it
 * yet, and so does one on a field their grant leaves out, or outside `filter`.
 */
export async function closeOpenDetections(holding: HoldingReach, throughId: number, status: 'treated' | 'dismissed', filter: DetectionFilter = {}) {
  let closedIds: number[] = []
  const outcome = await db.transaction(async () => {
    let query = db.selectFrom('detections').select(['id', 'field_id'])
      .where('farm_id', '=', holding.id).where('id', '<=', throughId)
      .where('status', 'not in', ['treated', 'dismissed'])
    if (filter.fieldId)
      query = query.where('field_id', '=', filter.fieldId)
    if (filter.kind)
      query = query.where('kind', '=', filter.kind as any)
    if (filter.severity)
      query = query.where('severity', '=', filter.severity as any)
    const rows = await query.execute()
    const ids = rows
      .filter(row => reachCovers([holding], holding.id, row.field_id === null ? null : Number(row.field_id)))
      .map(row => Number(row.id))
    closedIds = ids
    for (let i = 0; i < ids.length; i += UPDATE_CHUNK)
      await db.updateTable('detections').set({ status }).where('id', 'in', ids.slice(i, i + UPDATE_CHUNK)).execute()
    return { updated: ids.length, skipped: 0, matched: ids.length }
  }, sqliteWriteOptions())
  if (closedIds.length > 0)
    inBackground(`auto-read closed finding notifications farm ${holding.id}`, () => markFindingNotificationsReadForHolding(holding.id, closedIds))
  return outcome
}

export function coordinates(lat: unknown, lon: unknown): [number, number] | null {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return null
  return [lon, lat]
}
