import type { FarmPhotoRef } from './profiles'
import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { queryFallback } from '../query-fallback'
import { inTransaction } from '../transaction'
import { cleanText, publicPersonName } from './fields'
import { insertPhoto } from './photos'
import { deleteReviews } from './products'
import { editablePageId, isRun, publicProfile } from './profiles'

/** What customers say about a farm and its products: writing, reading, sorting and finding it helpful. */

type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')
const safely = queryFallback('farm reviews')

export const MAX_REVIEW_PHOTOS = 4
export const REVIEWS_PER_PAGE = 10

export interface FarmReviewRecord {
  id: number
  userId: number
  /** First name and an initial; empty when the account has no usable name. */
  person: string
  rating: number
  body: string
  /** The product it is about, null for the farm itself. A product the farm no longer sells still has its name here. */
  product: { id: number, name: string, listed: boolean } | null
  photos: FarmPhotoRef[]
  helpful: number
  /** Written by somebody who adopted a tree here, which the site knows for a fact. */
  adopter: boolean
  reply: string
  repliedAt: string
  createdAt: string
}

export const REVIEW_SORTS = ['newest', 'helpful', 'highest', 'lowest'] as const
export type ReviewSort = typeof REVIEW_SORTS[number]

export interface ReviewQuery {
  sort?: ReviewSort
  /** Only reviews with this many stars. */
  stars?: number
  /** Only reviews of this product, or of the farm itself with 0. */
  product?: number
  words?: string
  page?: number
}

const ORDERS: Record<ReviewSort, string> = {
  newest: 'r.created_at DESC, r.id DESC',
  helpful: 'helpful DESC, r.created_at DESC, r.id DESC',
  highest: 'r.rating DESC, r.created_at DESC, r.id DESC',
  lowest: 'r.rating ASC, r.created_at DESC, r.id DESC',
}

/** Read the choices off an address, leaving out what makes no sense. */
export function readReviewQuery(get: (key: string) => unknown): ReviewQuery {
  const whole = (key: string): number | undefined => {
    const sent = get(key)
    const value = sent === undefined || sent === null || sent === '' ? Number.NaN : Number(sent)
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined
  }
  const stars = whole('stars')
  return {
    sort: REVIEW_SORTS.find(id => id === get('sort')) ?? 'newest',
    ...(stars && stars <= 5 ? { stars } : {}),
    ...(whole('product') === undefined ? {} : { product: whole('product')! }),
    words: text(get('words')).trim().slice(0, 80),
    page: whole('page') || 1,
  }
}

/** Reviews everybody may read: not those staff hid, nor those of a product staff hid. */
const VISIBLE = `r.hidden_at IS NULL AND (r.farm_product_id = 0 OR EXISTS (SELECT 1 FROM farm_products v WHERE v.id = r.farm_product_id AND v.hidden_at IS NULL))`

async function toReviews(rows: Row[]): Promise<FarmReviewRecord[]> {
  const ids = rows.map(row => Number(row.id))
  const photos = ids.length > 0 ? await db.unsafe<Row>(`SELECT id, farm_review_id, caption FROM farm_photos WHERE farm_review_id IN (${ids.map(() => '?').join(', ')}) AND hidden_at IS NULL ORDER BY id`, ids) : []
  return rows.map(row => ({
    id: Number(row.id),
    userId: Number(row.user_id),
    person: publicPersonName(row.person),
    rating: Number(row.rating),
    body: text(row.body),
    product: Number(row.farm_product_id) > 0 ? { id: Number(row.farm_product_id), name: text(row.product_name), listed: !row.product_removed } : null,
    photos: photos.filter(photo => Number(photo.farm_review_id) === Number(row.id)).map(photo => ({ id: Number(photo.id), kind: 'review', caption: text(photo.caption), hidden: false })),
    helpful: Number(row.helpful ?? 0),
    adopter: Boolean(Number(row.adopter ?? 0)),
    reply: text(row.reply),
    repliedAt: text(row.replied_at),
    createdAt: text(row.created_at),
  }))
}

const COLUMNS = `r.*, u.name AS person, p.name AS product_name, p.removed_at AS product_removed, (SELECT COUNT(*) FROM farm_review_votes v WHERE v.farm_review_id = r.id) AS helpful`

export interface ReviewPage {
  reviews: FarmReviewRecord[]
  /** How many match, on all pages. */
  total: number
  page: number
  pages: number
  /** Of everything on the farm's page, whatever was asked for. */
  all: number
  /** How many gave the farm itself 5, 4, 3, 2 and 1 stars. */
  breakdown: [number, number, number, number, number]
}

export async function reviewsOf(profile: { id: number, farmId: number | null }, query: ReviewQuery = {}): Promise<ReviewPage> {
  const where = [`r.farm_profile_id = ?`, VISIBLE]
  const values: (string | number)[] = [profile.id]
  if (query.stars) {
    where.push('r.rating = ?')
    values.push(query.stars)
  }
  if (query.product !== undefined) {
    where.push('r.farm_product_id = ?')
    values.push(query.product)
  }
  if (query.words) {
    where.push(`(r.body LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')`)
    const like = `%${query.words.replace(/[\\%_]/g, char => `\\${char}`)}%`
    values.push(like, like)
  }
  const joins = 'FROM farm_reviews r LEFT JOIN farm_products p ON p.id = r.farm_product_id LEFT JOIN users u ON u.id = r.user_id'
  const [counted, stars] = await Promise.all([
    db.unsafe<Row>(`SELECT COUNT(*) AS total ${joins} WHERE ${where.join(' AND ')}`, values),
    db.unsafe<Row>(`SELECT r.rating, r.farm_product_id > 0 AS of_product, COUNT(*) AS total FROM farm_reviews r WHERE r.farm_profile_id = ? AND ${VISIBLE} GROUP BY r.rating, of_product`, [profile.id]),
  ])
  const total = Number(counted[0]?.total ?? 0)
  const pages = Math.max(1, Math.ceil(total / REVIEWS_PER_PAGE))
  const page = Math.min(pages, Math.max(1, query.page ?? 1))
  const rows = await db.unsafe<Row>(`
    SELECT ${COLUMNS}, EXISTS (SELECT 1 FROM tree_adoptions a WHERE a.user_id = r.user_id AND a.farm_id = ? AND a.status IN ('active', 'canceling', 'canceled') AND a.started_at IS NOT NULL) AS adopter
    ${joins} WHERE ${where.join(' AND ')} ORDER BY ${ORDERS[query.sort ?? 'newest']} LIMIT ? OFFSET ?`, [profile.farmId ?? 0, ...values, REVIEWS_PER_PAGE, (page - 1) * REVIEWS_PER_PAGE])
  const given = (rating: number): number => Number(stars.find(row => Number(row.rating) === rating && !Number(row.of_product))?.total ?? 0)
  return {
    reviews: await toReviews(rows),
    total,
    page,
    pages,
    all: stars.reduce((sum, row) => sum + Number(row.total), 0),
    breakdown: [given(5), given(4), given(3), given(2), given(1)],
  }
}

export interface RecentReview extends FarmReviewRecord { farmSlug: string, farmName: string }

/** The newest reviews of all published farms, one per farm. */
export async function recentReviews(limit = 6): Promise<RecentReview[]> {
  return safely(async () => {
    const rows = await db.unsafe<Row>(`
      SELECT ${COLUMNS}, f.slug, f.name AS farm_name FROM farm_reviews r
      JOIN farm_profiles f ON f.id = r.farm_profile_id AND f.status = 'published' AND f.farm_id IN (SELECT id FROM farms WHERE deleted_at IS NULL)
      LEFT JOIN farm_products p ON p.id = r.farm_product_id LEFT JOIN users u ON u.id = r.user_id
      WHERE ${VISIBLE} ORDER BY r.created_at DESC, r.id DESC LIMIT 60`)
    const firsts = rows.filter((row, index) => rows.findIndex(other => other.farm_profile_id === row.farm_profile_id) === index).slice(0, limit)
    const reviews = await toReviews(firsts)
    return reviews.map((review, index) => ({ ...review, farmSlug: text(firsts[index]!.slug), farmName: text(firsts[index]!.farm_name) }))
  }, [])
}

export type ReviewOutcome = { ok: true, id: number, isNew: boolean, slug: string } | { ok: false, reason: 'none' | 'unclaimed' | 'own' | 'invalid' | 'photo_full' }

/**
 * Review a farm or one of its products, or change one's own review. Only for
 * farms somebody runs, who can answer, and never by the people of the farm.
 * A picture is added to those there are; `removes` says which of them go.
 */
export async function saveReview(slug: unknown, userId: number, ownFarmIds: readonly number[], input: { rating: unknown, body: unknown, productId?: number | null, photo?: Uint8Array | null, removes?: (photoId: number) => boolean }, now = new Date()): Promise<ReviewOutcome> {
  const profile = await publicProfile(slug)
  if (!profile)
    return { ok: false, reason: 'none' }
  if (!isRun(profile) || !profile.farmId)
    return { ok: false, reason: 'unclaimed' }
  if (ownFarmIds.includes(profile.farmId))
    return { ok: false, reason: 'own' }
  const rating = Number(input.rating)
  const body = cleanText(input.body, 2000)
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || body.length < 10)
    return { ok: false, reason: 'invalid' }
  const at = now.toISOString()
  const productId = input.productId ?? 0
  return inTransaction(async (): Promise<ReviewOutcome> => {
    const existing = await db.selectFrom('farm_reviews').select(['id', 'rating', 'body']).where('farm_profile_id', '=', profile.id).where('farm_product_id', '=', productId).where('user_id', '=', userId).executeTakeFirst()
    // A review of something no longer sold can still be changed, but not begun.
    if (productId && !existing && !await db.selectFrom('farm_products').select(['id']).where('id', '=', productId).where('farm_profile_id', '=', profile.id).where('hidden_at', 'is', null).where('removed_at', 'is', null).executeTakeFirst())
      return { ok: false, reason: 'invalid' }
    const reviewId = existing ? Number(existing.id) : 0
    const held = existing ? (await db.selectFrom('farm_photos').select(['id']).where('farm_review_id', '=', reviewId).execute()).map(row => Number(row.id)) : []
    const removed = held.filter(id => input.removes?.(id))
    if (input.photo && held.length - removed.length >= MAX_REVIEW_PHOTOS)
      return { ok: false, reason: 'photo_full' }
    if (removed.length > 0)
      await db.deleteFrom('farm_photos').where('id', 'in', removed).execute()

    let id = reviewId
    if (!existing) {
      const row = await db.insertInto('farm_reviews').values({ uuid: randomUUID(), farm_profile_id: profile.id, farm_product_id: productId, user_id: userId, rating, body, created_at: at, updated_at: at }).returning(['id']).executeTakeFirstOrThrow()
      id = Number(row.id)
    }
    else if (Number(existing.rating) !== rating || existing.body !== body) {
      // The farm answered other words than these, and others found those helpful, so both go. What staff hid stays hidden.
      await db.updateTable('farm_reviews').set({ rating, body, reply: null, replied_at: null, updated_at: at } as never).where('id', '=', id).execute()
      await db.deleteFrom('farm_review_votes').where('farm_review_id', '=', id).execute()
    }
    else if (removed.length > 0 || input.photo) {
      await db.updateTable('farm_reviews').set({ updated_at: at }).where('id', '=', id).execute()
    }
    if (input.photo) {
      const photoId = await insertPhoto(profile.id, 'review', input.photo, '', at)
      await db.updateTable('farm_photos').set({ farm_review_id: id } as never).where('id', '=', photoId).execute()
    }
    return { ok: true, id, isNew: !existing, slug: profile.slug }
  }, sqliteWriteOptions())
}

export interface OwnReview { id: number, productId: number, rating: number, body: string, hidden: boolean, photos: number[] }

/** One's own reviews of a farm and its products, hidden or not. */
export async function ownReviews(profileId: number, userId: number): Promise<OwnReview[]> {
  const rows = await db.selectFrom('farm_reviews').select(['id', 'farm_product_id', 'rating', 'body', 'hidden_at']).where('farm_profile_id', '=', profileId).where('user_id', '=', userId).execute()
  const ids = rows.map(row => Number(row.id))
  const photos = ids.length > 0 ? await db.selectFrom('farm_photos').select(['id', 'farm_review_id']).where('farm_review_id', 'in', ids).orderBy('id', 'asc').execute() : []
  return rows.map(row => ({
    id: Number(row.id),
    productId: Number(row.farm_product_id),
    rating: Number(row.rating),
    body: text(row.body),
    hidden: Boolean(row.hidden_at),
    photos: photos.filter(photo => Number(photo.farm_review_id) === Number(row.id)).map(photo => Number(photo.id)),
  }))
}

export async function removeReview(slug: unknown, userId: number, productId = 0): Promise<boolean> {
  const profile = await publicProfile(slug)
  if (!profile)
    return false
  return inTransaction(async () => {
    const row = await db.selectFrom('farm_reviews').select(['id']).where('farm_profile_id', '=', profile.id).where('farm_product_id', '=', productId).where('user_id', '=', userId).executeTakeFirst()
    if (row)
      await deleteReviews([Number(row.id)])
    return Boolean(row)
  }, sqliteWriteOptions())
}

/** The farm's answer to a review; an empty one takes it back. */
export async function replyToReview(farmId: number, reviewId: number, reply: unknown, now = new Date()): Promise<{ replied: boolean } | null> {
  const profileId = await editablePageId(farmId)
  if (!profileId)
    return null
  const words = cleanText(reply, 1500)
  const at = now.toISOString()
  const row = await db.updateTable('farm_reviews').set({ reply: words || null, replied_at: words ? at : null } as never).where('id', '=', reviewId).where('farm_profile_id', '=', profileId).where('hidden_at', 'is', null).returning(['id']).executeTakeFirst()
  return row ? { replied: words !== '' } : null
}

export type VoteOutcome = { ok: true, helpful: number } | { ok: false, reason: 'none' | 'own' }

/** Say that a review helped, or take that back. Nobody votes for their own words, nor the farm for its own praise. */
export async function setHelpful(slug: unknown, reviewId: number, userId: number, ownFarmIds: readonly number[], helpful: boolean, now = new Date()): Promise<VoteOutcome> {
  const profile = await publicProfile(slug)
  const [review] = profile ? await db.unsafe<Row>(`SELECT r.user_id FROM farm_reviews r WHERE r.id = ? AND r.farm_profile_id = ? AND ${VISIBLE}`, [reviewId, profile.id]) : []
  if (!profile || !review)
    return { ok: false, reason: 'none' }
  if (Number(review.user_id) === userId || (profile.farmId && ownFarmIds.includes(profile.farmId)))
    return { ok: false, reason: 'own' }
  const at = now.toISOString()
  if (helpful)
    await db.unsafe('INSERT INTO farm_review_votes (farm_review_id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (farm_review_id, user_id) DO NOTHING', [reviewId, userId, at, at])
  else
    await db.deleteFrom('farm_review_votes').where('farm_review_id', '=', reviewId).where('user_id', '=', userId).execute()
  const [count] = await db.unsafe<Row>('SELECT COUNT(*) AS total FROM farm_review_votes WHERE farm_review_id = ?', [reviewId])
  return { ok: true, helpful: Number(count?.total ?? 0) }
}

/** Which of these reviews somebody found helpful. */
export async function votedFor(userId: number, reviewIds: readonly number[]): Promise<Set<number>> {
  if (reviewIds.length === 0)
    return new Set()
  const rows = await db.selectFrom('farm_review_votes').select(['farm_review_id']).where('user_id', '=', userId).where('farm_review_id', 'in', [...reviewIds]).execute()
  return new Set(rows.map(row => Number(row.farm_review_id)))
}

export interface VisitorPhoto { id: number, reviewId: number, person: string }

/** The newest pictures visitors put into their reviews of a farm, for its photos. */
export async function visitorPhotosOf(profileId: number, limit = 12): Promise<VisitorPhoto[]> {
  const rows = await db.unsafe<Row>(`
    SELECT photo.id, r.id AS review_id, u.name AS person FROM farm_photos photo
    JOIN farm_reviews r ON r.id = photo.farm_review_id AND ${VISIBLE} LEFT JOIN users u ON u.id = r.user_id
    WHERE photo.farm_profile_id = ? AND photo.kind = 'review' AND photo.hidden_at IS NULL ORDER BY photo.id DESC LIMIT ?`, [profileId, limit])
  return rows.map(row => ({ id: Number(row.id), reviewId: Number(row.review_id), person: publicPersonName(row.person) }))
}
