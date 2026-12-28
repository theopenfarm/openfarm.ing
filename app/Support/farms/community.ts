import type { FarmCard, FarmPostRecord, FarmProfileRecord } from './profiles'
import type { SiteLocale } from '../translations'
import type { PostKind, ReportReason, ReportSubject } from './fields'
import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { DEMO_ARABLE_FARM } from '../content/demo-arable'
import { DEMO_FARM } from '../content/demo-field'
import { DEMO_LIVESTOCK_FARM } from '../content/demo-livestock'
import { inTransaction } from '../transaction'
import { cleanLine, cleanText, POST_KINDS, readEmail, readPhone, readProducts, readWebsite, REPORT_REASONS, REPORT_SUBJECTS } from './fields'
import { addPostPhoto } from './photos'
import { editablePageId, freeSlug, isRun, postsOf, publicProfile, searchFarms } from './profiles'

/** Posts, followers, reviews and reports: what people do with a farm's page. */

type Row = Record<string, unknown>

export interface PostInput { kind: PostKind, title: string, body: string, happensOn: string | null }

export function isCalendarDay(value: string): boolean {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value)
}

export function readPost(get: (key: string) => unknown): PostInput | null {
  const kind = POST_KINDS.find(id => id === get('kind')) ?? 'news'
  const title = cleanLine(get('title'), 140)
  const body = cleanText(get('body'), 3000)
  const day = cleanLine(get('happens_on'), 10)
  if (title.length < 3 || body.length < 3 || (day !== '' && !isCalendarDay(day)) || (kind === 'event' && !day))
    return null
  return { kind, title, body, happensOn: day || null }
}

/** Posts a farm can put up in a day: followers are told about each. */
export const MAX_POSTS_PER_DAY = 6

export type PostOutcome = { ok: true, id: number, published: boolean } | { ok: false, reason: 'none' | 'too_many' | 'photo_full' }

export async function addPost(farmId: number, userId: number, post: PostInput, photo: Uint8Array | null, caption: unknown, now = new Date()): Promise<PostOutcome> {
  return inTransaction(async (): Promise<PostOutcome> => {
    const profile = await db.selectFrom('farm_profiles').select(['id', 'status']).where('farm_id', '=', farmId).where('source', '!=', 'sample').executeTakeFirst()
    if (!profile)
      return { ok: false, reason: 'none' }
    const profileId = Number(profile.id)
    const recent = await db.selectFrom('farm_posts').select(['id']).where('farm_profile_id', '=', profileId).where('created_at', '>', new Date(now.getTime() - 86_400_000).toISOString()).execute()
    if (recent.length >= MAX_POSTS_PER_DAY)
      return { ok: false, reason: 'too_many' }
    const at = now.toISOString()
    const photoId = photo ? await addPostPhoto(profileId, photo, caption, at) : null
    if (photo && photoId === null)
      return { ok: false, reason: 'photo_full' }
    const row = await db.insertInto('farm_posts').values({
      uuid: randomUUID(),
      farm_profile_id: profileId,
      author_user_id: userId,
      kind: post.kind,
      title: post.title,
      body: post.body,
      happens_on: post.happensOn,
      farm_photo_id: photoId,
      created_at: at,
      updated_at: at,
    }).returning(['id']).executeTakeFirstOrThrow()
    return { ok: true, id: Number(row.id), published: profile.status === 'published' }
  }, sqliteWriteOptions())
}

/** Take a post down, its picture with it. */
export async function removePost(farmId: number, postId: number): Promise<boolean> {
  return inTransaction(async () => {
    const profileId = await editablePageId(farmId)
    if (!profileId)
      return false
    const row = await db.deleteFrom('farm_posts').where('id', '=', postId).where('farm_profile_id', '=', profileId).returning(['id', 'farm_photo_id']).executeTakeFirst()
    if (!row)
      return false
    if (row.farm_photo_id != null)
      await db.deleteFrom('farm_photos').where('id', '=', Number(row.farm_photo_id)).where('farm_profile_id', '=', profileId).where('kind', '=', 'post').execute()
    return true
  }, sqliteWriteOptions())
}

/** Follow a farm, or stop. The farm sees how many follow it, never who. Null when there is no such page. */
export async function setFollowing(slug: unknown, userId: number, following: boolean, now = new Date()): Promise<{ slug: string, followers: number } | null> {
  const profile = await publicProfile(slug)
  if (!profile)
    return null
  if (following) {
    const at = now.toISOString()
    await db.unsafe('INSERT INTO farm_follows (farm_profile_id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (farm_profile_id, user_id) DO NOTHING', [profile.id, userId, at, at])
  }
  else {
    await db.deleteFrom('farm_follows').where('farm_profile_id', '=', profile.id).where('user_id', '=', userId).execute()
  }
  const [count] = await db.unsafe<Row>('SELECT COUNT(*) AS total FROM farm_follows WHERE farm_profile_id = ?', [profile.id])
  return { slug: profile.slug, followers: Number(count?.total ?? 0) }
}

export async function isFollowing(profileId: number, userId: number): Promise<boolean> {
  return Boolean(await db.selectFrom('farm_follows').select(['id']).where('farm_profile_id', '=', profileId).where('user_id', '=', userId).executeTakeFirst())
}

/** The farms somebody follows, and what those farms posted. */
export async function followingFeed(userId: number, limit = 40): Promise<{ farms: Pick<FarmCard, 'id' | 'slug' | 'name' | 'region' | 'town'>[], posts: FarmPostRecord[] }> {
  const rows = await db.unsafe<Row>(`
    SELECT p.id, p.slug, p.name, p.region, p.town FROM farm_follows f
    JOIN farm_profiles p ON p.id = f.farm_profile_id AND p.status = 'published'
    WHERE f.user_id = ? AND (p.farm_id IS NULL OR p.farm_id IN (SELECT id FROM farms WHERE deleted_at IS NULL))
    ORDER BY p.name COLLATE NOCASE`, [userId])
  const farms = rows.map(row => ({ id: Number(row.id), slug: String(row.slug), name: String(row.name), region: String(row.region ?? ''), town: String(row.town ?? '') }))
  return { farms, posts: await postsOf(farms.map(farm => farm.id), limit) }
}

export type ReviewOutcome = { ok: true, id: number, isNew: boolean, slug: string } | { ok: false, reason: 'none' | 'unclaimed' | 'own' | 'invalid' }

/**
 * Write a review, or change one's own. Only for farms somebody runs, who can
 * answer it, and never by the people of the farm.
 */
export async function saveReview(slug: unknown, userId: number, ownFarmIds: readonly number[], input: { rating: unknown, body: unknown }, now = new Date()): Promise<ReviewOutcome> {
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
  return inTransaction(async () => {
    const existing = await db.selectFrom('farm_reviews').select(['id', 'rating', 'body']).where('farm_profile_id', '=', profile.id).where('user_id', '=', userId).executeTakeFirst()
    if (existing) {
      // The farm answered other words than these, so its answer goes. What staff hid stays hidden.
      const changed = Number(existing.rating) !== rating || existing.body !== body
      if (changed)
        await db.updateTable('farm_reviews').set({ rating, body, reply: null, replied_at: null, updated_at: at } as never).where('id', '=', Number(existing.id)).execute()
      return { ok: true as const, id: Number(existing.id), isNew: false, slug: profile.slug }
    }
    const row = await db.insertInto('farm_reviews').values({ uuid: randomUUID(), farm_profile_id: profile.id, user_id: userId, rating, body, created_at: at, updated_at: at }).returning(['id']).executeTakeFirstOrThrow()
    return { ok: true as const, id: Number(row.id), isNew: true, slug: profile.slug }
  }, sqliteWriteOptions())
}

/** One's own review of a farm, hidden or not. */
export async function ownReview(profileId: number, userId: number): Promise<{ id: number, rating: number, body: string, hidden: boolean } | null> {
  const row = await db.selectFrom('farm_reviews').select(['id', 'rating', 'body', 'hidden_at']).where('farm_profile_id', '=', profileId).where('user_id', '=', userId).executeTakeFirst()
  return row ? { id: Number(row.id), rating: Number(row.rating), body: String(row.body ?? ''), hidden: Boolean(row.hidden_at) } : null
}

export async function removeReview(slug: unknown, userId: number): Promise<boolean> {
  const profile = await publicProfile(slug)
  if (!profile)
    return false
  return Boolean(await db.deleteFrom('farm_reviews').where('farm_profile_id', '=', profile.id).where('user_id', '=', userId).returning(['id']).executeTakeFirst())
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

export type ReportOutcome = { ok: true, id: number } | { ok: false, reason: 'none' | 'invalid' }

/** Whether the thing reported is on this farm's page. */
async function subjectExists(profileId: number, subject: ReportSubject, subjectId: number): Promise<boolean> {
  const table = ({ photo: 'farm_photos', post: 'farm_posts', review: 'farm_reviews' } as const)[subject as 'photo' | 'post' | 'review']
  return Boolean(await db.selectFrom(table).select(['id']).where('id', '=', subjectId).where('farm_profile_id', '=', profileId).where('hidden_at', 'is', null).executeTakeFirst())
}

/**
 * Report a page or something on it. Open to everybody, signed in or not. The
 * same report by the same account is kept once while it is open.
 */
export async function fileReport(slug: unknown, reporterId: number | null, input: { subject: unknown, subjectId: number | null, reason: unknown, details: unknown, email: unknown, locale?: SiteLocale }, now = new Date()): Promise<ReportOutcome> {
  const profile = await publicProfile(slug)
  if (!profile)
    return { ok: false, reason: 'none' }
  const subject = REPORT_SUBJECTS.find(id => id === input.subject) ?? 'profile'
  const reason: ReportReason | undefined = REPORT_REASONS.find(id => id === input.reason)
  const details = cleanText(input.details, 1000)
  const email = readEmail(input.email)
  if (!reason || email === null || (reason !== 'closed' && details.length < 10))
    return { ok: false, reason: 'invalid' }
  if (subject !== 'profile' && (!input.subjectId || !await subjectExists(profile.id, subject, input.subjectId)))
    return { ok: false, reason: 'invalid' }
  const subjectId = subject === 'profile' ? null : input.subjectId
  if (reporterId) {
    const open = await db.unsafe<Row>('SELECT id FROM farm_reports WHERE farm_profile_id = ? AND reporter_user_id = ? AND subject = ? AND COALESCE(subject_id, 0) = ? AND reason = ? AND status = \'open\'', [profile.id, reporterId, subject, subjectId ?? 0, reason])
    if (open[0])
      return { ok: true, id: Number(open[0].id) }
  }
  const at = now.toISOString()
  const row = await db.insertInto('farm_reports').values({ uuid: randomUUID(), farm_profile_id: profile.id, subject, subject_id: subjectId, reason, details, reporter_user_id: reporterId, reporter_email: reporterId ? null : email || null, reporter_locale: input.locale ?? 'en', status: 'open', created_at: at, updated_at: at }).returning(['id']).executeTakeFirstOrThrow()
  return { ok: true, id: Number(row.id) }
}

export type SuggestOutcome = { ok: true, id: number } | { ok: false, reason: 'name' | 'place' | 'source' | 'contact' | 'known', slug?: string }

const plainName = (name: string): string => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '')

/**
 * Write a listing for a farm nobody runs here yet, from a public page that
 * says it exists. It waits for staff before anybody else sees it. `by` is who
 * suggested it, null for one that staff bring in (`buddy farms:directory`).
 */
export async function addListing(by: number | null, get: (key: string) => unknown, options: { dryRun?: boolean, now?: Date } = {}): Promise<SuggestOutcome> {
  const name = cleanLine(get('name'), 160)
  if (name.length < 2)
    return { ok: false, reason: 'name' }
  const region = cleanLine(get('region'), 120)
  const town = cleanLine(get('town'), 120)
  if (!region || !town)
    return { ok: false, reason: 'place' }
  const sourceUrl = readWebsite(get('source_url'))
  if (!sourceUrl)
    return { ok: false, reason: 'source' }
  const website = readWebsite(get('website'))
  const email = readEmail(get('email'))
  const phone = readPhone(get('phone'))
  if (website === null || email === null || phone === null)
    return { ok: false, reason: 'contact' }

  return inTransaction(async (): Promise<SuggestOutcome> => {
    // Listed already, or waiting to be: by name in the same town, or by website.
    const rows = await db.unsafe<Row>('SELECT slug, name, town, website, status FROM farm_profiles WHERE status IN (\'published\', \'pending\', \'hidden\')')
    const known = rows.find(row =>
      (plainName(String(row.name)) === plainName(name) && plainName(String(row.town ?? '')) === plainName(town))
      || (website !== '' && String(row.website ?? '').toLowerCase() === website.toLowerCase()))
    if (known)
      return { ok: false, reason: 'known', ...(known.status === 'published' ? { slug: String(known.slug) } : {}) }

    if (options.dryRun)
      return { ok: true, id: 0 }

    const at = (options.now ?? new Date()).toISOString()
    const row = await db.insertInto('farm_profiles').values({
      uuid: randomUUID(),
      farm_id: null,
      slug: await freeSlug(name, town),
      name,
      about: cleanText(get('about'), 600),
      region,
      town,
      postal_code: cleanLine(get('postal_code'), 16),
      street: cleanLine(get('street'), 160),
      email,
      phone,
      website,
      products: readProducts(get('products')),
      status: 'pending',
      source: by === null ? 'staff' : 'community',
      source_url: sourceUrl,
      suggested_by: by,
      created_at: at,
      updated_at: at,
    }).returning(['id']).executeTakeFirstOrThrow()
    return { ok: true, id: Number(row.id) }
  }, sqliteWriteOptions())
}

/**
 * List the holdings nobody owns, by name and region only, so that whoever runs
 * one can ask for it. They wait for staff like every other listing.
 */
export async function listOwnerlessHoldings(options: { dryRun?: boolean, now?: Date } = {}): Promise<string[]> {
  const samples = [DEMO_FARM.slug, DEMO_ARABLE_FARM.slug, DEMO_LIVESTOCK_FARM.slug]
  return inTransaction(async () => {
    const farms = await db.unsafe<Row>(`SELECT id, name, region FROM farms WHERE user_id IS NULL AND deleted_at IS NULL AND slug NOT IN (${samples.map(() => '?').join(', ')}) AND id NOT IN (SELECT farm_id FROM farm_profiles WHERE farm_id IS NOT NULL) ORDER BY id`, samples)
    const at = (options.now ?? new Date()).toISOString()
    for (const farm of options.dryRun ? [] : farms) {
      await db.insertInto('farm_profiles').values({ uuid: randomUUID(), farm_id: Number(farm.id), slug: await freeSlug(String(farm.name), String(farm.region ?? '')), name: String(farm.name).slice(0, 160), region: String(farm.region ?? '').slice(0, 120), status: 'pending', source: 'staff', created_at: at, updated_at: at }).execute()
    }
    return farms.map(farm => String(farm.name))
  }, sqliteWriteOptions())
}

/** Farms like this one: from the same region first, then with the same practices or products. */
export async function similarFarms(profile: FarmProfileRecord, limit = 3): Promise<FarmCard[]> {
  const inRegion = profile.region ? (await searchFarms({ region: profile.region })).farms.filter(farm => farm.id !== profile.id) : []
  if (inRegion.length >= limit)
    return inRegion.slice(0, limit)
  const kin = (farm: FarmCard): number => farm.practices.filter(id => profile.practices.includes(id)).length + farm.offers.filter(id => profile.offers.includes(id)).length
  const others = (await searchFarms()).farms
    .filter(farm => farm.id !== profile.id && kin(farm) > 0 && !inRegion.some(near => near.id === farm.id))
    .sort((a, b) => kin(b) - kin(a))
  return [...inRegion, ...others].slice(0, limit)
}
