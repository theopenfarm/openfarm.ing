import type { Availability, ProductCategory, ProductInput } from './fields'
import type { FarmPhotoRef } from './profiles'
import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { inTransaction } from '../transaction'
import { AVAILABILITIES, months, PRODUCT_CATEGORIES } from './fields'
import { insertPhoto } from './photos'
import { editablePageId } from './profiles'

/** What a farm sells, as cards on its page that customers can review one by one. */

/** Enough for a farm shop; each can have a picture, and those are in every backup. */
export const MAX_PRODUCTS = 40

export interface FarmProductRecord {
  id: number
  profileId: number
  name: string
  category: ProductCategory
  description: string
  priceCents: number | null
  unit: string
  /** Months with any, 1 to 12; empty for all year. */
  season: number[]
  availability: Availability
  photo: FarmPhotoRef | null
  rating: number | null
  reviewCount: number
  hidden: boolean
}

type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')

/** The products of these farms, what there is right now first. `hidden` adds those staff took down, for the farm itself. */
export async function catalogOf(profileIds: readonly number[], options: { hidden?: boolean } = {}): Promise<FarmProductRecord[]> {
  if (profileIds.length === 0)
    return []
  const rows = await db.unsafe<Row>(`
    SELECT p.*, photo.id AS photo_id, photo.caption AS photo_caption, r.total, r.mean
    FROM farm_products p
    LEFT JOIN farm_photos photo ON photo.id = p.farm_photo_id AND photo.hidden_at IS NULL
    LEFT JOIN (SELECT farm_product_id, COUNT(*) AS total, AVG(rating) AS mean FROM farm_reviews WHERE farm_product_id > 0 AND hidden_at IS NULL GROUP BY farm_product_id) r ON r.farm_product_id = p.id
    WHERE p.farm_profile_id IN (${profileIds.map(() => '?').join(', ')}) AND p.removed_at IS NULL ${options.hidden ? '' : 'AND p.hidden_at IS NULL'}
    ORDER BY CASE p.availability WHEN 'available' THEN 0 WHEN 'soon' THEN 1 ELSE 2 END, p.id`, [...profileIds])
  return rows.map(row => ({
    id: Number(row.id),
    profileId: Number(row.farm_profile_id),
    name: text(row.name),
    category: PRODUCT_CATEGORIES.find(id => id === row.category) ?? 'other',
    description: text(row.description),
    priceCents: row.price_cents == null ? null : Number(row.price_cents),
    unit: text(row.unit),
    season: months(row.season),
    availability: AVAILABILITIES.find(id => id === row.availability) ?? 'available',
    photo: row.photo_id == null ? null : { id: Number(row.photo_id), kind: 'product', caption: text(row.photo_caption) || text(row.name), hidden: false },
    rating: row.total == null ? null : Math.round(Number(row.mean) * 10) / 10,
    reviewCount: Number(row.total ?? 0),
    hidden: Boolean(row.hidden_at),
  }))
}

export type ProductOutcome = { ok: true, id: number, isNew: boolean } | { ok: false, reason: 'none' | 'gone' | 'products_full' }

/** Add a product, or change one of the holding's own. A new picture takes the old one's place; null leaves it as it is. */
export async function saveProduct(farmId: number, productId: number | null, input: ProductInput, photo: Uint8Array | null, options: { removePhoto?: boolean, now?: Date } = {}): Promise<ProductOutcome> {
  const at = (options.now ?? new Date()).toISOString()
  return inTransaction(async (): Promise<ProductOutcome> => {
    const profileId = await editablePageId(farmId)
    if (!profileId)
      return { ok: false, reason: 'none' }
    const listed = await db.selectFrom('farm_products').select(['id', 'farm_photo_id']).where('farm_profile_id', '=', profileId).where('removed_at', 'is', null).execute()
    const existing = productId ? listed.find(row => Number(row.id) === productId) : undefined
    if (productId && !existing)
      return { ok: false, reason: 'gone' }
    if (!existing && listed.length >= MAX_PRODUCTS)
      return { ok: false, reason: 'products_full' }

    const held = existing?.farm_photo_id == null ? null : Number(existing.farm_photo_id)
    if (held && (photo || options.removePhoto))
      await db.deleteFrom('farm_photos').where('id', '=', held).where('farm_profile_id', '=', profileId).where('kind', '=', 'product').execute()
    const photoId = photo ? await insertPhoto(profileId, 'product', photo, input.name, at) : options.removePhoto ? null : held
    const values = { ...input, farm_photo_id: photoId, updated_at: at }
    if (existing) {
      await db.updateTable('farm_products').set(values as never).where('id', '=', Number(existing.id)).execute()
      return { ok: true, id: Number(existing.id), isNew: false }
    }
    const row = await db.insertInto('farm_products').values({ ...values, uuid: randomUUID(), farm_profile_id: profileId, created_at: at } as never).returning(['id']).executeTakeFirstOrThrow()
    return { ok: true, id: Number(row.id), isNew: true }
  }, sqliteWriteOptions())
}

/**
 * Take a product off the page, its picture with it. What customers wrote about
 * it stays on the farm's page under its name, so a bad review cannot be
 * removed by listing the product anew.
 */
export async function removeProduct(farmId: number, productId: number, now = new Date()): Promise<boolean> {
  return inTransaction(async () => {
    const profileId = await editablePageId(farmId)
    if (!profileId)
      return false
    const row = await db.updateTable('farm_products').set({ removed_at: now.toISOString(), farm_photo_id: null } as never).where('id', '=', productId).where('farm_profile_id', '=', profileId).where('removed_at', 'is', null).returning(['id']).executeTakeFirst()
    if (!row)
      return false
    const photos = await db.unsafe<Row>('SELECT id FROM farm_photos WHERE farm_profile_id = ? AND kind = \'product\' AND id NOT IN (SELECT farm_photo_id FROM farm_products WHERE farm_photo_id IS NOT NULL)', [profileId])
    if (photos.length > 0)
      await db.deleteFrom('farm_photos').where('id', 'in', photos.map(photo => Number(photo.id))).execute()
    if (!await db.selectFrom('farm_reviews').select(['id']).where('farm_product_id', '=', productId).executeTakeFirst())
      await db.deleteFrom('farm_products').where('id', '=', productId).execute()
    return true
  }, sqliteWriteOptions())
}

/** Delete these reviews with their votes and pictures, inside the caller's transaction. */
export async function deleteReviews(reviewIds: readonly number[]): Promise<void> {
  if (reviewIds.length === 0)
    return
  await db.deleteFrom('farm_review_votes').where('farm_review_id', 'in', [...reviewIds]).execute()
  await db.deleteFrom('farm_photos').where('farm_review_id', 'in', [...reviewIds]).execute()
  await db.deleteFrom('farm_reviews').where('id', 'in', [...reviewIds]).execute()
}
