import type { FarmPhotoRef } from './profiles'
import { createHash } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { inTransaction } from '../transaction'
import type { PhotoWidth } from './photo-sizes'
import { cleanLine } from './fields'
import { smallPhoto } from './photo-sizes'
import { editablePageId } from './profiles'

/**
 * The pictures on a farm's page. The browser sends them scaled down as JPEG
 * and `readPhoto` (finding-photos.ts) takes the camera's notes out again.
 */

/** Room for a good gallery: pictures are in the database and so in every backup of it. */
export const MAX_GALLERY = 12
const MAX_POST_PHOTOS = 60

export type PhotoOutcome = { ok: true, id: number } | { ok: false, reason: 'gallery_full' | 'none' }

export async function insertPhoto(profileId: number, kind: FarmPhotoRef['kind'], photo: Uint8Array, caption: unknown, at: string): Promise<number> {
  const row = await db.insertInto('farm_photos').values({
    farm_profile_id: profileId,
    kind,
    caption: cleanLine(caption, 200),
    sha256: createHash('sha256').update(photo).digest('hex'),
    byte_length: photo.length,
    // The generated row type calls a binary column text; SQLite keeps the bytes as they are.
    content: new Uint8Array(photo) as never,
    created_at: at,
    updated_at: at,
  }).returning(['id']).executeTakeFirstOrThrow()
  return Number(row.id)
}

/** Add a picture to a holding's page. There is one logo and one cover, so a new one takes the old one's place. */
export async function addPhoto(farmId: number, kind: 'cover' | 'logo' | 'gallery', photo: Uint8Array, caption: unknown, now = new Date()): Promise<PhotoOutcome> {
  return inTransaction(async (): Promise<PhotoOutcome> => {
    const profileId = await editablePageId(farmId)
    if (!profileId)
      return { ok: false, reason: 'none' }
    const same = await db.selectFrom('farm_photos').select(['id']).where('farm_profile_id', '=', profileId).where('kind', '=', kind).execute()
    if (kind === 'gallery' && same.length >= MAX_GALLERY)
      return { ok: false, reason: 'gallery_full' }
    if (kind !== 'gallery')
      await db.deleteFrom('farm_photos').where('farm_profile_id', '=', profileId).where('kind', '=', kind).execute()
    return { ok: true, id: await insertPhoto(profileId, kind, photo, caption, now.toISOString()) }
  }, sqliteWriteOptions())
}

/** Store the picture of a post, inside the caller's transaction. Null when the page has no room for more. */
export async function addPostPhoto(profileId: number, photo: Uint8Array, caption: unknown, at: string): Promise<number | null> {
  const held = await db.selectFrom('farm_photos').select(['id']).where('farm_profile_id', '=', profileId).where('kind', '=', 'post').execute()
  return held.length >= MAX_POST_PHOTOS ? null : insertPhoto(profileId, 'post', photo, caption, at)
}

/** Pictures of posts and products go with those, and a customer's picture is not the farm's to change. */
const OWN_KINDS = ['cover', 'logo', 'gallery'] as const

/** Remove a picture, or give it another caption, on the holding's own page only. */
export async function changePhoto(farmId: number, photoId: number, change: { remove: true } | { caption: unknown }, now = new Date()): Promise<boolean> {
  const profileId = await editablePageId(farmId)
  if (!profileId)
    return false
  const row = 'remove' in change
    ? await db.deleteFrom('farm_photos').where('id', '=', photoId).where('farm_profile_id', '=', profileId).where('kind', 'in', OWN_KINDS).returning(['id']).executeTakeFirst()
    : await db.updateTable('farm_photos').set({ caption: cleanLine(change.caption, 200), updated_at: now.toISOString() }).where('id', '=', photoId).where('farm_profile_id', '=', profileId).where('kind', 'in', OWN_KINDS).returning(['id']).executeTakeFirst()
  return Boolean(row)
}

export interface PhotoFile { bytes: Uint8Array<ArrayBuffer>, type: 'image/jpeg' | 'image/webp' }

/** A picture to send, whole or in one of the small widths. `hidden` also reads one that staff took down. */
export async function photoFile(profileId: number, photoId: number, width: PhotoWidth | null, options: { hidden?: boolean } = {}): Promise<PhotoFile | null> {
  const row = await db.selectFrom('farm_photos').select(['sha256', 'hidden_at']).where('id', '=', photoId).where('farm_profile_id', '=', profileId).executeTakeFirst()
  if (!row || (row.hidden_at && !options.hidden))
    return null
  const read = async (): Promise<Uint8Array<ArrayBuffer> | null> => {
    const stored = await db.selectFrom('farm_photos').select(['content']).where('id', '=', photoId).executeTakeFirst() as { content?: unknown } | undefined
    return stored?.content instanceof Uint8Array ? new Uint8Array(stored.content) : null
  }
  const small = width ? await smallPhoto(String(row.sha256), width, read) : null
  if (small)
    return { bytes: small, type: 'image/webp' }
  const bytes = await read()
  return bytes && { bytes, type: 'image/jpeg' }
}

/** A picture that is not shown to everybody, for the people of the farm (`farmIds`) or for staff (null). */
export async function hiddenPhotoFile(slug: string, photoId: number, width: PhotoWidth | null, farmIds: readonly number[] | null): Promise<PhotoFile | null> {
  const profile = await db.selectFrom('farm_profiles').select(['id', 'farm_id']).where('slug', '=', slug).executeTakeFirst()
  if (!profile || (farmIds && !farmIds.includes(Number(profile.farm_id))))
    return null
  return photoFile(Number(profile.id), photoId, width, { hidden: true })
}
