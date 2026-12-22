import { db, sqliteWriteOptions } from '@stacksjs/database'
import { holdingId } from './farmer-ownership'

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

export async function updateDetections(farmIds: number[], ids: number[], status: NonNullable<ReturnType<typeof detectionStatus>>) {
  if (!farmIds.length || !ids.length)
    return { updated: 0, skipped: ids.length, matched: 0 }
  return db.transaction(async () => {
    const rows = await db.selectFrom('detections').innerJoin('missions', 'missions.id', '=', 'detections.mission_id')
      .select(['detections.id as id', 'detections.status as status'])
      .where('missions.farm_id', 'in', farmIds).where('detections.id', 'in', ids).execute()
    const changes = rows.filter(row => row.status !== status).map(row => Number(row.id))
    const updated = changes.length ? await db.updateTable('detections').set({ status }).where('id', 'in', changes).returning(['id']).execute() : []
    return { updated: updated.length, skipped: ids.length - updated.length, matched: rows.length }
  }, sqliteWriteOptions())
}

export function coordinates(lat: unknown, lon: unknown): [number, number] | null {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return null
  return [lon, lat]
}
