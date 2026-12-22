import { db } from '@stacksjs/database'
import { safeJsonArray } from './incident-record'

/** What a fence energiser last reported before an incident. */
export interface FenceReading {
  kv: number
  /** When the energiser reported it. */
  at: string
  sensorName: string
}

/** A reading older than this says nothing about the fence at the time. */
const FENCE_READING_MAX_AGE_MS = 60 * 60_000

/** `6.2 kV`, `6200 V` or a bare number, which is kilovolts. */
export function parseFenceKv(reading: unknown): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*(kv|v)?\s*$/i.exec(String(reading ?? ''))
  if (!match)
    return null
  const value = Number(match[1]!.replace(',', '.'))
  const kv = match[2]?.toLowerCase() === 'v' ? value / 1000 : value
  return kv <= 20 ? Math.round(kv * 100) / 100 : null
}

/**
 * The fence voltage that held at `now`: the newest reading within the hour
 * from an energiser, one on the incident's own field first. Null when none
 * reported a voltage in that time.
 */
export async function fenceReadingAt(farmId: number, fieldId: number | null, now: Date): Promise<FenceReading | null> {
  const rows = await db.selectFrom('security_sensors')
    .select(['name', 'field_id', 'last_reading', 'last_heartbeat_at'])
    .where('farm_id', '=', farmId)
    .where('kind', '=', 'fence_energiser')
    .where('last_heartbeat_at', '>', new Date(now.getTime() - FENCE_READING_MAX_AGE_MS).toISOString())
    .where('last_heartbeat_at', '<=', now.toISOString())
    .orderBy('last_heartbeat_at', 'desc')
    .execute()
  const readings = rows.flatMap((row) => {
    const kv = parseFenceKv(row.last_reading)
    return kv === null ? [] : [{ fieldId: row.field_id === null ? null : Number(row.field_id), kv, at: String(row.last_heartbeat_at), sensorName: String(row.name ?? '') }]
  })
  const chosen = readings.find(reading => fieldId !== null && reading.fieldId === fieldId) ?? readings[0]
  return chosen ? { kv: chosen.kv, at: chosen.at, sensorName: chosen.sensorName } : null
}

/** The fence reading stored with an incident when it was raised. */
export function storedFenceReading(responseLog: unknown): FenceReading | null {
  const entry = safeJsonArray(responseLog).find(item => item.actor === 'system:fence')
  return (entry?.fence as FenceReading | undefined) ?? null
}
