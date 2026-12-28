import type { FarmOffer, FarmPractice, FarmProfileInput, OpeningHours, PostKind } from './fields'
import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { queryFallback } from '../query-fallback'
import { inTransaction } from '../transaction'
import { choices, FARM_OFFERS, FARM_PRACTICES, openingHours, products, publicPersonName, slugBase } from './fields'

const safely = queryFallback('farms')

export const PROFILE_STATUSES = ['draft', 'pending', 'published', 'hidden', 'declined'] as const
export type ProfileStatus = typeof PROFILE_STATUSES[number]
export type ProfileSource = 'owner' | 'community' | 'staff' | 'sample'

export interface FarmPhotoRef { id: number, kind: 'cover' | 'logo' | 'gallery' | 'post', caption: string, hidden: boolean }

export interface FarmProfileRecord {
  id: number
  /** The holding that runs the page, null while nobody has claimed it. */
  farmId: number | null
  slug: string
  name: string
  tagline: string
  about: string
  foundedYear: number | null
  hectares: number | null
  region: string
  town: string
  postalCode: string
  street: string
  email: string
  phone: string
  website: string
  instagram: string
  facebook: string
  youtube: string
  practices: FarmPractice[]
  offers: FarmOffer[]
  products: string[]
  hours: OpeningHours | null
  hoursNote: string
  status: ProfileStatus
  source: ProfileSource
  sourceUrl: string
  suggestedBy: number | null
  publishedAt: string
  claimedAt: string
  verifiedAt: string
  verifiedVia: string
}

export interface FarmCard extends FarmProfileRecord {
  cover: FarmPhotoRef | null
  logo: FarmPhotoRef | null
  followers: number
  rating: number | null
  reviewCount: number
}

export interface FarmPostRecord {
  id: number
  profileId: number
  farmSlug: string
  farmName: string
  kind: PostKind
  title: string
  body: string
  happensOn: string
  photoId: number | null
  photoCaption: string
  createdAt: string
}

export interface FarmReviewRecord {
  id: number
  userId: number
  /** First name and an initial; empty when the account has no usable name. */
  person: string
  rating: number
  body: string
  /** Written by somebody who adopted a tree here, which the site knows for a fact. */
  adopter: boolean
  reply: string
  repliedAt: string
  createdAt: string
}

export interface FarmPage extends FarmCard {
  gallery: FarmPhotoRef[]
  posts: FarmPostRecord[]
  reviews: FarmReviewRecord[]
}

type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')
const number = (value: unknown): number | null => value === null || value === undefined ? null : Number(value)

export function profileFromRow(row: Row): FarmProfileRecord {
  return {
    id: Number(row.id),
    farmId: number(row.farm_id),
    slug: text(row.slug),
    name: text(row.name),
    tagline: text(row.tagline),
    about: text(row.about),
    foundedYear: number(row.founded_year),
    hectares: number(row.hectares),
    region: text(row.region),
    town: text(row.town),
    postalCode: text(row.postal_code),
    street: text(row.street),
    email: text(row.email),
    phone: text(row.phone),
    website: text(row.website),
    instagram: text(row.instagram),
    facebook: text(row.facebook),
    youtube: text(row.youtube),
    practices: choices(row.practices, FARM_PRACTICES),
    offers: choices(row.offers, FARM_OFFERS),
    products: products(row.products),
    hours: openingHours(row.opening_hours),
    hoursNote: text(row.hours_note),
    status: PROFILE_STATUSES.find(status => status === row.status) ?? 'draft',
    source: (['owner', 'community', 'staff', 'sample'] as const).find(source => source === row.source) ?? 'owner',
    sourceUrl: text(row.source_url),
    suggestedBy: number(row.suggested_by),
    publishedAt: text(row.published_at),
    claimedAt: text(row.claimed_at),
    verifiedAt: text(row.verified_at),
    verifiedVia: text(row.verified_via),
  }
}

/** Whether a listing is open to be claimed. The made-up farms of the demonstration are nobody's. */
export function canBeClaimed(profile: Pick<FarmProfileRecord, 'claimedAt' | 'source' | 'status'>): boolean {
  return profile.status === 'published' && profile.source !== 'sample' && !profile.claimedAt
}

/** Whether somebody runs the page, so it can be reviewed and can answer. */
export function isRun(profile: Pick<FarmProfileRecord, 'claimedAt' | 'source'>): boolean {
  return profile.source !== 'sample' && Boolean(profile.claimedAt)
}

/** Published pages, but not that of a holding that was deleted since. */
const PUBLIC_PROFILES = `status = 'published' AND (farm_id IS NULL OR farm_id IN (SELECT id FROM farms WHERE deleted_at IS NULL))`

/** Add what a list shows of each farm: pictures, followers and rating. */
async function toCards(profiles: FarmProfileRecord[]): Promise<FarmCard[]> {
  if (profiles.length === 0)
    return []
  const ids = profiles.map(profile => profile.id)
  const marks = ids.map(() => '?').join(', ')
  const [photos, follows, ratings] = await Promise.all([
    db.unsafe<Row>(`SELECT id, farm_profile_id, kind, caption FROM farm_photos WHERE farm_profile_id IN (${marks}) AND kind IN ('cover', 'logo') AND hidden_at IS NULL ORDER BY id`, ids),
    db.unsafe<Row>(`SELECT farm_profile_id, COUNT(*) AS total FROM farm_follows WHERE farm_profile_id IN (${marks}) GROUP BY farm_profile_id`, ids),
    db.unsafe<Row>(`SELECT farm_profile_id, COUNT(*) AS total, AVG(rating) AS mean FROM farm_reviews WHERE farm_profile_id IN (${marks}) AND hidden_at IS NULL GROUP BY farm_profile_id`, ids),
  ])
  const picture = (id: number, kind: 'cover' | 'logo'): FarmPhotoRef | null => {
    const row = photos.findLast(photo => Number(photo.farm_profile_id) === id && photo.kind === kind)
    return row ? { id: Number(row.id), kind, caption: text(row.caption), hidden: false } : null
  }
  return profiles.map((profile) => {
    const rated = ratings.find(row => Number(row.farm_profile_id) === profile.id)
    return {
      ...profile,
      cover: picture(profile.id, 'cover'),
      logo: picture(profile.id, 'logo'),
      followers: Number(follows.find(row => Number(row.farm_profile_id) === profile.id)?.total ?? 0),
      rating: rated ? Math.round(Number(rated.mean) * 10) / 10 : null,
      reviewCount: Number(rated?.total ?? 0),
    }
  })
}

export const FARMS_PER_PAGE = 24

export interface FarmSearch {
  query?: string
  region?: string
  practice?: string
  offer?: string
  /** Only listings waiting for their farm. */
  unclaimed?: boolean
  sort?: 'newest' | 'name' | 'followed'
  page?: number
}

const plain = (value: string): string => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036F]/g, '').replace(/\u00DF/g, 'ss')

/** The directory: published farms that match, one page of them, and the regions there are to pick from. */
export async function searchFarms(search: FarmSearch = {}): Promise<{ farms: FarmCard[], total: number, pages: number, page: number, regions: string[] }> {
  return safely(async () => {
    const rows = await db.unsafe<Row>(`SELECT * FROM farm_profiles WHERE ${PUBLIC_PROFILES} ORDER BY published_at DESC, id DESC`)
    const all = rows.map(profileFromRow)
    const regions = [...new Set(all.map(farm => farm.region).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'))
    // Every word has to turn up somewhere, so "eggs bavaria" finds what a person means by it.
    const words = plain(search.query ?? '').split(/\s+/).filter(Boolean).slice(0, 8)
    const found = all.filter((farm) => {
      if (search.region && farm.region !== search.region)
        return false
      if (search.practice && !farm.practices.some(id => id === search.practice))
        return false
      if (search.offer && !farm.offers.some(id => id === search.offer))
        return false
      if (search.unclaimed && !canBeClaimed(farm))
        return false
      const haystack = words.length > 0 ? plain([farm.name, farm.tagline, farm.region, farm.town, farm.postalCode, farm.products.join(' '), farm.about].join(' ')) : ''
      return words.every(word => haystack.includes(word))
    })
    if (search.sort === 'name') {
      found.sort((a, b) => a.name.localeCompare(b.name, 'de'))
    }
    else if (search.sort === 'followed') {
      const counts = new Map((await db.unsafe<Row>('SELECT farm_profile_id, COUNT(*) AS total FROM farm_follows GROUP BY farm_profile_id')).map(row => [Number(row.farm_profile_id), Number(row.total)]))
      found.sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
    }
    const pages = Math.max(1, Math.ceil(found.length / FARMS_PER_PAGE))
    const page = Math.min(pages, Math.max(1, Math.trunc(search.page ?? 1) || 1))
    return { farms: await toCards(found.slice((page - 1) * FARMS_PER_PAGE, page * FARMS_PER_PAGE)), total: found.length, pages, page, regions }
  }, { farms: [], total: 0, pages: 1, page: 1, regions: [] })
}

export function cleanSlug(raw: unknown): string {
  return String(raw ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 90)
}

/** The published profile at an address, or null. Throws when the table cannot be read. */
export async function publicProfile(slug: unknown): Promise<FarmProfileRecord | null> {
  const clean = cleanSlug(slug)
  if (!clean)
    return null
  const [row] = await db.unsafe<Row>(`SELECT * FROM farm_profiles WHERE slug = ? AND ${PUBLIC_PROFILES}`, [clean])
  return row ? profileFromRow(row) : null
}

export async function photosOf(profileId: number, options: { hidden?: boolean } = {}): Promise<FarmPhotoRef[]> {
  const rows = await db.unsafe<Row>(`SELECT id, kind, caption, hidden_at FROM farm_photos WHERE farm_profile_id = ? ${options.hidden ? '' : 'AND hidden_at IS NULL'} ORDER BY id`, [profileId])
  return rows.map(row => ({ id: Number(row.id), kind: row.kind as FarmPhotoRef['kind'], caption: text(row.caption), hidden: Boolean(row.hidden_at) }))
}

function postFromRow(row: Row): FarmPostRecord {
  return {
    id: Number(row.id),
    profileId: Number(row.farm_profile_id),
    farmSlug: text(row.slug),
    farmName: text(row.name),
    kind: (['news', 'harvest', 'offer', 'event'] as const).find(kind => kind === row.kind) ?? 'news',
    title: text(row.title),
    body: text(row.body),
    happensOn: text(row.happens_on),
    photoId: number(row.photo_id),
    photoCaption: text(row.photo_caption),
    createdAt: text(row.created_at),
  }
}

/** Posts of published farms, newest first: of these farms, or of every farm when none are named. `drafts` is for a farm looking at its own page before it is online. */
export async function postsOf(profileIds: readonly number[] | null, limit = 20, options: { drafts?: boolean } = {}): Promise<FarmPostRecord[]> {
  if (profileIds?.length === 0)
    return []
  const rows = await db.unsafe<Row>(`
    SELECT p.*, f.slug, f.name, photo.id AS photo_id, photo.caption AS photo_caption
    FROM farm_posts p
    JOIN (SELECT id, slug, name FROM farm_profiles WHERE ${options.drafts ? '1 = 1' : PUBLIC_PROFILES}) f ON f.id = p.farm_profile_id
    LEFT JOIN farm_photos photo ON photo.id = p.farm_photo_id AND photo.hidden_at IS NULL
    WHERE p.hidden_at IS NULL ${profileIds ? `AND p.farm_profile_id IN (${profileIds.map(() => '?').join(', ')})` : ''}
    ORDER BY p.created_at DESC, p.id DESC LIMIT ?`, [...(profileIds ?? []), Math.max(1, Math.min(100, limit))])
  return rows.map(postFromRow)
}

export async function reviewsOf(profileId: number, farmId: number | null, limit = 50): Promise<FarmReviewRecord[]> {
  const rows = await db.unsafe<Row>(`
    SELECT r.*, u.name AS person,
      EXISTS (SELECT 1 FROM tree_adoptions a WHERE a.user_id = r.user_id AND a.farm_id = ? AND a.status IN ('active', 'canceling', 'canceled') AND a.started_at IS NOT NULL) AS adopter
    FROM farm_reviews r LEFT JOIN users u ON u.id = r.user_id
    WHERE r.farm_profile_id = ? AND r.hidden_at IS NULL
    ORDER BY r.created_at DESC, r.id DESC LIMIT ?`, [farmId ?? 0, profileId, limit])
  return rows.map(row => ({
    id: Number(row.id),
    userId: Number(row.user_id),
    person: publicPersonName(row.person),
    rating: Number(row.rating),
    body: text(row.body),
    adopter: Boolean(Number(row.adopter)),
    reply: text(row.reply),
    repliedAt: text(row.replied_at),
    createdAt: text(row.created_at),
  }))
}

async function pageOf(profile: FarmProfileRecord, options: { hidden?: boolean, drafts?: boolean } = {}): Promise<FarmPage> {
  const [[card], photos, reviews] = await Promise.all([toCards([profile]), photosOf(profile.id, options), reviewsOf(profile.id, profile.farmId)])
  return { ...card!, gallery: photos.filter(photo => photo.kind === 'gallery'), posts: await postsOf([profile.id], 12, options), reviews }
}

/** Everything on a farm's public page, or null when there is none at this address. */
export async function publicFarmPage(slug: unknown): Promise<FarmPage | null> {
  const profile = await publicProfile(slug)
  return profile ? pageOf(profile) : null
}

/**
 * The address to write to. While nobody has claimed a listing, a claim code
 * goes to it, so the page says only that there is one.
 */
export function publicEmail(farm: Pick<FarmProfileRecord, 'claimedAt' | 'source' | 'status' | 'email'>): string {
  return canBeClaimed(farm) ? '' : farm.email
}

/** What reads and API answers may say about a farm: everything on its page and nothing about who wrote it. */
export function publicFarmJson(farm: FarmCard): Record<string, unknown> {
  const { id, farmId, source, sourceUrl, suggestedBy, status, verifiedVia, cover, logo, claimedAt, ...shown } = farm
  const photo = (ref: FarmPhotoRef | null) => ref ? { url: `/api/farm-profiles/${farm.slug}/photos/${ref.id}`, caption: ref.caption } : null
  return { ...shown, email: publicEmail(farm), cover: photo(cover), logo: photo(logo), claimed: Boolean(claimedAt), sample: source === 'sample' }
}

/** The page of a holding as its own people see it, published or not. */
export async function profileOfFarm(farmId: number): Promise<FarmPage | null> {
  const row = await db.selectFrom('farm_profiles').selectAll().where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
  return row ? pageOf(profileFromRow(row), { hidden: true, drafts: true }) : null
}

/** The page as visitors would see it, for the people who run it and before it is online. */
export async function farmPagePreview(slug: unknown, farmIds: readonly number[]): Promise<FarmPage | null> {
  const row = await db.selectFrom('farm_profiles').selectAll().where('slug', '=', cleanSlug(slug)).where('status', '!=', 'published').executeTakeFirst() as Row | undefined
  return row && row.farm_id != null && farmIds.includes(Number(row.farm_id)) ? pageOf(profileFromRow(row), { drafts: true }) : null
}

/** Those of these holdings that have no public page yet, which a claimed listing can become. */
export async function holdingsWithoutPage<T extends { id: number }>(holdings: readonly T[]): Promise<T[]> {
  if (holdings.length === 0)
    return []
  const rows = await db.selectFrom('farm_profiles').select(['farm_id']).where('farm_id', 'in', holdings.map(holding => holding.id)).execute()
  return holdings.filter(holding => !rows.some(row => Number(row.farm_id) === holding.id))
}

/** The published pages of these holdings, to link to from what they sell. */
export async function publicSlugsOfFarms(farmIds: readonly number[]): Promise<Map<number, string>> {
  const ids = [...new Set(farmIds)].filter(id => Number.isSafeInteger(id) && id > 0)
  if (ids.length === 0)
    return new Map()
  return safely(async () => {
    const rows = await db.unsafe<Row>(`SELECT farm_id, slug FROM farm_profiles WHERE farm_id IN (${ids.map(() => '?').join(', ')}) AND ${PUBLIC_PROFILES}`, ids)
    return new Map(rows.map(row => [Number(row.farm_id), text(row.slug)]))
  }, new Map<number, string>())
}

/** Addresses that are pages of their own under `/farms/`. */
const RESERVED_SLUGS = new Set(['suggest', 'claim', 'following', 'new', 'edit'])

export async function freeSlug(name: string, place = ''): Promise<string> {
  const base = slugBase(name)
  const candidates = [base, ...(place ? [`${base}-${slugBase(place)}`.slice(0, 84)] : [])]
  for (let n = 2; n < 100; n++)
    candidates.push(`${base}-${n}`)
  for (const slug of candidates) {
    if (!RESERVED_SLUGS.has(slug) && !await db.selectFrom('farm_profiles').select(['id']).where('slug', '=', slug).executeTakeFirst())
      return slug
  }
  return `${base}-${randomUUID().slice(0, 8)}`
}

/**
 * The holding's own page, started from its name and region when it has none.
 * Nothing else is copied: what a farm shows to everybody is its own choice.
 */
export async function startProfile(farmId: number, now = new Date()): Promise<{ id: number, slug: string, created: boolean } | null> {
  return inTransaction(async () => {
    const existing = await db.selectFrom('farm_profiles').select(['id', 'slug']).where('farm_id', '=', farmId).executeTakeFirst()
    if (existing)
      return { id: Number(existing.id), slug: text(existing.slug), created: false }
    const farm = await db.selectFrom('farms').select(['name', 'region']).where('id', '=', farmId).where('deleted_at', 'is', null).executeTakeFirst()
    if (!farm)
      return null
    const at = now.toISOString()
    const slug = await freeSlug(text(farm.name), text(farm.region))
    const row = await db.insertInto('farm_profiles').values({
      uuid: randomUUID(),
      farm_id: farmId,
      slug,
      name: text(farm.name).slice(0, 160),
      region: text(farm.region).slice(0, 120),
      status: 'draft',
      source: 'owner',
      claimed_at: at,
      created_at: at,
      updated_at: at,
    }).returning(['id']).executeTakeFirstOrThrow()
    return { id: Number(row.id), slug, created: true }
  }, sqliteWriteOptions())
}

/**
 * The page of a holding that its people may change, or null. The pages of the
 * made-up farms are written by every deploy, so nobody edits them.
 */
export async function editablePageId(farmId: number): Promise<number | null> {
  const row = await db.selectFrom('farm_profiles').select(['id']).where('farm_id', '=', farmId).where('source', '!=', 'sample').executeTakeFirst()
  return row ? Number(row.id) : null
}

/**
 * Save one section. False when the holding has no page yet.
 *
 * "Verified" is a statement about a farm of this name (and, when its website
 * proved it, about that website), so it does not carry over to another one.
 */
export async function saveProfile(farmId: number, values: Partial<FarmProfileInput>, now = new Date()): Promise<{ saved: boolean, verificationLost: boolean }> {
  return inTransaction(async () => {
    const row = await db.selectFrom('farm_profiles').select(['id', 'name', 'website', 'verified_at', 'verified_via']).where('farm_id', '=', farmId).where('source', '!=', 'sample').executeTakeFirst()
    if (!row)
      return { saved: false, verificationLost: false }
    const renamed = values.name !== undefined && values.name.toLowerCase() !== text(row.name).toLowerCase()
    const moved = values.website !== undefined && row.verified_via === 'website' && values.website !== text(row.website)
    const verificationLost = Boolean(row.verified_at) && (renamed || moved)
    await db.updateTable('farm_profiles').set({ ...values, ...(verificationLost ? { verified_at: null, verified_via: null } : {}), updated_at: now.toISOString() } as never).where('id', '=', Number(row.id)).execute()
    return { saved: true, verificationLost }
  }, sqliteWriteOptions())
}

export type PublishOutcome = 'published' | 'unpublished' | 'incomplete' | 'hidden' | 'none'

/** Put the page online or take it offline. What staff took down stays down until they put it back. */
export async function setPublished(farmId: number, online: boolean, now = new Date()): Promise<PublishOutcome> {
  const row = await db.selectFrom('farm_profiles').selectAll().where('farm_id', '=', farmId).where('source', '!=', 'sample').executeTakeFirst() as Row | undefined
  if (!row)
    return 'none'
  const profile = profileFromRow(row)
  if (profile.status === 'hidden')
    return 'hidden'
  if (online && ((!profile.tagline && !profile.about) || (!profile.region && !profile.town)))
    return 'incomplete'
  const at = now.toISOString()
  await db.updateTable('farm_profiles').set({ status: online ? 'published' : 'draft', ...(online && !profile.publishedAt ? { published_at: at } : {}), updated_at: at })
    .where('id', '=', profile.id).where('status', '!=', 'hidden').execute()
  return online ? 'published' : 'unpublished'
}
