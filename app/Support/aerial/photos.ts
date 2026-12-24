import type { GroundPart } from './ground'
import type { FetchLike, GroundBox } from './sources'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { boxOf, groundOf } from './ground'
import { fetchPhoto } from './sources'

/**
 * Keeps an aerial photo of every holding's fields.
 *
 * `refreshAerials` compares the ground each holding's fields take up with the
 * photos in store, fetches what is missing and drops what no longer fits, so
 * a changed outline gets its photo on the next run without anyone asking.
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** The authorities fly each place every two or three years. */
const REFRESH_AFTER = { picture: 365 * DAY, none: 30 * DAY, failed: HOUR } as const
/** One run stays short; the next one goes on where it stopped. */
const MAX_PER_RUN = 24
const AT_ONCE = 4

type Row = Record<string, any>
export interface AerialRun { fetched: number, missing: number, failed: number, dropped: number }

async function store(farmId: number, part: string, answer: Awaited<ReturnType<typeof fetchPhoto>>, at: string): Promise<void> {
  await db.transaction(async () => {
    const [farm] = await db.unsafe<{ id: unknown }>('SELECT id FROM farms WHERE id = ? AND deleted_at IS NULL AND slug NOT LIKE \'erased-%\'', [farmId])
    // The holding can have been deleted while its photo was on the way.
    if (!farm)
      return
    // An old photo is better than none: keep it when no newer one could be had.
    if (answer.outcome !== 'picture') {
      const kept = await db.updateTable('farm_aerials').set({ checked_at: at, updated_at: at })
        .where('farm_id', '=', farmId).where('part', '=', part).where('outcome', '=', 'picture').returning(['id']).execute()
      if (kept.length > 0)
        return
    }
    await db.deleteFrom('farm_aerials').where('farm_id', '=', farmId).where('part', '=', part).execute()
    await db.insertInto('farm_aerials').values({
      farm_id: farmId,
      part,
      outcome: answer.outcome,
      checked_at: at,
      created_at: at,
      updated_at: at,
      ...answer.outcome === 'picture'
        ? { source: answer.source, byte_length: answer.bytes.length, sha256: createHash('sha256').update(answer.bytes).digest('hex'), content_base64: Buffer.from(answer.bytes).toString('base64') }
        : { source: null, byte_length: 0, sha256: null, content_base64: null },
    }).execute()
  }, sqliteWriteOptions())
}

export async function refreshAerials(options: { now?: Date, get?: FetchLike, limit?: number } = {}): Promise<AerialRun> {
  const now = options.now ?? new Date()
  const run: AerialRun = { fetched: 0, missing: 0, failed: 0, dropped: 0 }
  const due: Array<{ farmId: number, part: GroundPart }> = []
  const farms = await db.unsafe<{ id: unknown }>('SELECT id FROM farms WHERE deleted_at IS NULL AND slug NOT LIKE \'erased-%\' ORDER BY id')
  for (const farmId of farms.map(row => Number(row.id))) {
    const parts = await groundOf(farmId)
    const rows = await db.selectFrom('farm_aerials').select(['id', 'part', 'outcome', 'checked_at']).where('farm_id', '=', farmId).execute() as Row[]
    const wanted = new Set(parts.map(part => part.key))
    for (const row of rows.filter(item => !wanted.has(String(item.part)))) {
      await db.deleteFrom('farm_aerials').where('id', '=', Number(row.id)).execute()
      run.dropped++
    }
    for (const part of parts) {
      const row = rows.find(item => item.part === part.key)
      if (!row || now.getTime() - Date.parse(String(row.checked_at)) >= REFRESH_AFTER[row.outcome as keyof typeof REFRESH_AFTER])
        due.push({ farmId, part })
    }
  }

  const queue = due.slice(0, options.limit ?? MAX_PER_RUN)
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const answer = await fetchPhoto(next.part.box, options.get)
      await store(next.farmId, next.part.key, answer, now.toISOString())
      if (answer.outcome === 'failed')
        log.warn(`[aerial] no authority answered for a photo of holding ${next.farmId}; it is asked again in an hour`)
      run[answer.outcome === 'picture' ? 'fetched' : answer.outcome === 'none' ? 'missing' : 'failed']++
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  return run
}

export const photoUrl = (farmId: number, id: number) => `/api/aerials/${id}?farm=${farmId}`

export interface StoredPhoto { id: number, source: string, box: GroundBox, url: string }

/** The photos of a holding, by the rectangle they show. */
export async function photosOf(farmId: number): Promise<Map<string, StoredPhoto>> {
  const rows = await db.selectFrom('farm_aerials').select(['id', 'part', 'source']).where('farm_id', '=', farmId).where('outcome', '=', 'picture').execute() as Row[]
  return new Map(rows.flatMap((row) => {
    const box = boxOf(row.part)
    return box ? [[String(row.part), { id: Number(row.id), source: String(row.source), box, url: photoUrl(farmId, Number(row.id)) }] as const] : []
  }))
}

/** The photo that shows most of this ground, to lie under a map of it. Null when none shows any. */
export async function photoUnder(farmId: number, places: ReadonlyArray<readonly [number, number]>): Promise<StoredPhoto | null> {
  let best: StoredPhoto | null = null
  let most = 0
  for (const photo of (await photosOf(farmId)).values()) {
    const [west, south, east, north] = photo.box
    const inside = places.filter(([lon, lat]) => lon >= west && lon <= east && lat >= south && lat <= north).length
    if (inside > most) {
      most = inside
      best = photo
    }
  }
  return best
}
