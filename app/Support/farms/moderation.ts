import type { ClaimMethod } from './claims'
import type { ReportReason, ReportSubject } from './fields'
import type { FarmProfileRecord } from './profiles'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { inTransaction } from '../transaction'
import { deleteReviews } from './products'
import { profileFromRow } from './profiles'

/** What staff decide about: listings people suggested, claims without proof, and reports. */

type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')

export interface OpenClaim {
  id: number
  method: ClaimMethod
  role: string
  message: string
  phone: string
  createdAt: string
  person: string
  personEmail: string
  slug: string
  farmName: string
  farmEmail: string
  farmWebsite: string
  sourceUrl: string
  /** Approving gives the claimant the records of a holding, not only the page. */
  handsOverHolding: boolean
  /** Another open claim is on the same farm. */
  contested: boolean
  ownListing: boolean
}

export interface OpenReport {
  id: number
  subject: ReportSubject
  subjectId: number | null
  reason: ReportReason
  details: string
  createdAt: string
  /** Who reported it: an account's address, the address left, or '' for nobody. */
  reporter: string
  slug: string
  farmName: string
  farmStatus: string
  /** What the report is about, as far as it is text. */
  excerpt: string
  canRelease: boolean
}

export interface ModerationQueue { claims: OpenClaim[], listings: (FarmProfileRecord & { suggestedByEmail: string })[], reports: OpenReport[], hidden: FarmProfileRecord[] }

export async function moderationQueue(): Promise<ModerationQueue> {
  const [claims, listings, reports, hidden] = await Promise.all([
    db.unsafe<Row>(`
      SELECT c.*, u.name AS person, u.email AS person_email, p.slug, p.name AS farm_name, p.email AS farm_email, p.website, p.source_url, p.farm_id, p.claimed_at, p.suggested_by,
        (SELECT COUNT(*) FROM farm_claims o WHERE o.farm_profile_id = c.farm_profile_id AND o.status = 'pending') AS rivals
      FROM farm_claims c JOIN farm_profiles p ON p.id = c.farm_profile_id LEFT JOIN users u ON u.id = c.user_id
      WHERE c.status = 'pending' AND c.method = 'review' ORDER BY c.id LIMIT 100`),
    db.unsafe<Row>(`SELECT p.*, u.email AS suggester FROM farm_profiles p LEFT JOIN users u ON u.id = p.suggested_by WHERE p.status = 'pending' ORDER BY p.id LIMIT 100`),
    db.unsafe<Row>(`
      SELECT r.*, p.slug, p.name AS farm_name, p.status AS farm_status, p.tagline, p.source, p.claimed_at, u.email AS account,
        (SELECT title || ': ' || body FROM farm_posts WHERE id = r.subject_id AND r.subject = 'post') AS post_text,
        (SELECT rating || '/5: ' || body FROM farm_reviews WHERE id = r.subject_id AND r.subject = 'review') AS review_text,
        (SELECT caption FROM farm_photos WHERE id = r.subject_id AND r.subject = 'photo') AS photo_text,
        (SELECT name || CASE WHEN description <> '' THEN ': ' || description ELSE '' END FROM farm_products WHERE id = r.subject_id AND r.subject = 'product') AS product_text,
        (SELECT body || ' / ' || COALESCE(answer, '') FROM farm_questions WHERE id = r.subject_id AND r.subject = 'question') AS question_text
      FROM farm_reports r JOIN farm_profiles p ON p.id = r.farm_profile_id LEFT JOIN users u ON u.id = r.reporter_user_id
      WHERE r.status = 'open' ORDER BY r.id LIMIT 100`),
    db.unsafe<Row>(`SELECT * FROM farm_profiles WHERE status = 'hidden' ORDER BY updated_at DESC LIMIT 50`),
  ])
  return {
    claims: claims.map(row => ({
      id: Number(row.id),
      method: row.method as ClaimMethod,
      role: text(row.role),
      message: text(row.message),
      phone: text(row.phone),
      createdAt: text(row.created_at),
      person: text(row.person),
      personEmail: text(row.person_email),
      slug: text(row.slug),
      farmName: text(row.farm_name),
      farmEmail: text(row.farm_email),
      farmWebsite: text(row.website),
      sourceUrl: text(row.source_url),
      handsOverHolding: row.farm_id != null && !row.claimed_at,
      contested: Number(row.rivals) > 1,
      ownListing: row.suggested_by != null && Number(row.suggested_by) === Number(row.user_id),
    })),
    listings: listings.map(row => ({ ...profileFromRow(row), suggestedByEmail: text(row.suggester) })),
    reports: reports.map(row => ({
      id: Number(row.id),
      subject: row.subject as ReportSubject,
      subjectId: row.subject_id == null ? null : Number(row.subject_id),
      reason: row.reason as ReportReason,
      details: text(row.details),
      createdAt: text(row.created_at),
      reporter: text(row.account || row.reporter_email),
      slug: text(row.slug),
      farmName: text(row.farm_name),
      farmStatus: text(row.farm_status),
      excerpt: text(row.post_text ?? row.review_text ?? row.photo_text ?? row.product_text ?? row.question_text ?? row.tagline).slice(0, 400),
      canRelease: row.subject === 'profile' && Boolean(row.claimed_at) && (row.source === 'community' || row.source === 'staff'),
    })),
    hidden: hidden.map(profileFromRow),
  }
}

/** How much is waiting for staff. */
export async function moderationCount(): Promise<number> {
  const [row] = await db.unsafe<Row>(`SELECT (SELECT COUNT(*) FROM farm_claims WHERE status = 'pending' AND method = 'review') + (SELECT COUNT(*) FROM farm_profiles WHERE status = 'pending') + (SELECT COUNT(*) FROM farm_reports WHERE status = 'open') AS total`)
  return Number(row?.total ?? 0)
}

export type ListingDecision = 'approve' | 'decline' | 'hide' | 'restore'

const LISTING_MOVES: Record<ListingDecision, { from: readonly string[], to: string }> = {
  approve: { from: ['pending'], to: 'published' },
  decline: { from: ['pending'], to: 'declined' },
  hide: { from: ['published'], to: 'hidden' },
  restore: { from: ['hidden'], to: 'published' },
}

/** Move a listing on. Only from where that decision makes sense, so two clicks do not undo each other. */
export async function decideListing(profileId: number, decision: ListingDecision, now = new Date()): Promise<boolean> {
  const move = LISTING_MOVES[decision]
  const at = now.toISOString()
  const row = await db.updateTable('farm_profiles')
    .set({ status: move.to, updated_at: at } as never)
    .where('id', '=', profileId)
    .where('status', 'in', [...move.from] as any)
    .returning(['id', 'published_at'])
    .executeTakeFirst()
  if (row && move.to === 'published' && !row.published_at)
    await db.updateTable('farm_profiles').set({ published_at: at }).where('id', '=', profileId).execute()
  return Boolean(row)
}

export type ReportDecision = 'dismiss' | 'hide' | 'release'

/**
 * Settle a report: leave things as they are, take down what it is about, or
 * take the page away from whoever claimed it. Every open report about the
 * same thing is settled with it. Answers with the ids that were.
 */
export async function decideReport(reportId: number, staffId: number, decision: ReportDecision, now = new Date()): Promise<{ settled: number[], profileId: number, subject: ReportSubject, formerFarmId: number | null } | null> {
  return inTransaction(async () => {
    const report = await db.selectFrom('farm_reports').selectAll().where('id', '=', reportId).where('status', '=', 'open').executeTakeFirst() as Row | undefined
    if (!report)
      return null
    const profileId = Number(report.farm_profile_id)
    const subject = report.subject as ReportSubject
    const subjectId = report.subject_id == null ? null : Number(report.subject_id)
    const at = now.toISOString()
    const listing = await db.selectFrom('farm_profiles').select(['farm_id', 'claimed_at', 'source']).where('id', '=', profileId).executeTakeFirst()

    if (decision === 'release') {
      // Only a listing that was there before its claim can go back to being one.
      if (!listing?.claimed_at || !['community', 'staff'].includes(text(listing.source)))
        return null
      await releaseProfile(profileId, at)
    }
    else if (decision === 'hide') {
      if (subject === 'profile') {
        await db.updateTable('farm_profiles').set({ status: 'hidden', updated_at: at }).where('id', '=', profileId).where('status', '=', 'published').execute()
      }
      else {
        const table = ({ photo: 'farm_photos', post: 'farm_posts', review: 'farm_reviews', product: 'farm_products', question: 'farm_questions' } as const)[subject]
        await db.updateTable(table).set({ hidden_at: at } as never).where('id', '=', subjectId ?? 0).where('farm_profile_id', '=', profileId).execute()
      }
    }

    const same = decision === 'dismiss'
      ? [{ id: reportId }]
      : await db.unsafe<Row>('SELECT id FROM farm_reports WHERE farm_profile_id = ? AND subject = ? AND COALESCE(subject_id, 0) = ? AND status = \'open\'', [profileId, subject, subjectId ?? 0])
    const settled = same.map(row => Number(row.id))
    await db.updateTable('farm_reports').set({ status: decision === 'dismiss' ? 'dismissed' : 'upheld', handled_by: staffId, handled_at: at, updated_at: at }).where('id', 'in', settled).execute()
    return { settled, profileId, subject, formerFarmId: listing?.farm_id == null ? null : Number(listing.farm_id) }
  }, sqliteWriteOptions())
}

/**
 * Take a claimed listing back from who claimed it. What they put up goes with
 * them, and the listing waits for staff to look at it before it is online again.
 * The contact details go too: they may be theirs by now, and an address on the
 * listing is what the next claim is proven with.
 */
async function releaseProfile(profileId: number, at: string): Promise<void> {
  // What people asked was meant for the farm, and not for whoever this was.
  for (const table of ['farm_posts', 'farm_questions', 'farm_page_days'] as const)
    await db.deleteFrom(table).where('farm_profile_id', '=', profileId).execute()
  // What customers wrote about the farm stays, with their pictures. What they wrote about goods nobody is known to sell does not.
  await deleteReviews((await db.selectFrom('farm_reviews').select(['id']).where('farm_profile_id', '=', profileId).where('farm_product_id', '>', 0).execute()).map(row => Number(row.id)))
  await db.deleteFrom('farm_products').where('farm_profile_id', '=', profileId).execute()
  await db.deleteFrom('farm_photos').where('farm_profile_id', '=', profileId).where('kind', '!=', 'review').execute()
  await db.updateTable('farm_profiles').set({ farm_id: null, claimed_at: null, verified_at: null, verified_via: null, email: null, phone: null, website: null, instagram: null, facebook: null, youtube: null, special_days: null, latitude: null, longitude: null, map_precision: 'area', status: 'pending', updated_at: at } as never).where('id', '=', profileId).execute()
}
