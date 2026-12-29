import type { SiteLocale } from '../translations'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { job, resolveQueueDriver } from '@stacksjs/queue'
import { savedAccountLocale } from '../account-preferences'
import { createInboxNotification, getNotificationSnoozeUntil, holdingNotificationRecipients, isChannelEnabledForUser } from '../notifications/inbox'
import { sendPushToUser } from '../notifications/push'
import { ADMIN_ROLES } from '../staff-access'
import { fillPlaceholders, siteLocale, translationsFor } from '../translations'
import { publicPersonName } from './fields'

/**
 * Who is told what about a farm's page. Everything goes to the inbox and, for
 * those who turned it on, as a push. Only what somebody may be waiting for
 * away from the site goes out as an email (`app/Jobs/SendFarmEmail.ts`).
 *
 * None of this may fail the action that caused it, so failures are logged.
 */

type Copy = ReturnType<typeof translationsFor>['farmNotices']
type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')

interface Notice {
  type: string
  /** Written in the language the recipient chose. */
  text: (copy: Copy) => { title: string, body: string }
  href: string
  sourceKey: string
  farmId?: number | null
  farmName?: string
}

async function tell(userId: number, notice: Notice): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return
  try {
    const { title, body } = notice.text(translationsFor(await savedAccountLocale(userId) ?? 'en').farmNotices)
    if (await isChannelEnabledForUser(userId, 'in_app', 'operations')) {
      const item = await createInboxNotification(userId, { type: notice.type, category: 'operations', severity: 'info', title, body, farmId: notice.farmId ?? null, farmName: notice.farmName ?? '', href: notice.href, sourceKey: notice.sourceKey })
      // Told before, so a job that runs twice does not push twice.
      if (!item)
        return
    }
    if (!getNotificationSnoozeUntil(userId) && await isChannelEnabledForUser(userId, 'push', 'operations'))
      await sendPushToUser(userId, { title, body, url: notice.href, tag: notice.sourceKey, severity: 'info', category: 'operations' })
  }
  catch (error) {
    log.warn(`[farms/notifications] ${notice.type} did not reach user ${userId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function quietly(what: string, run: () => Promise<void>): Promise<void> {
  try {
    await run()
  }
  catch (error) {
    log.warn(`[farms/notifications] ${what}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export type FarmEmail
  = | { kind: 'claim_code', claimId: number, locale: SiteLocale }
    | { kind: 'claim_decided', claimId: number }
    | { kind: 'report_decided', reportId: number, locale: SiteLocale }
    | { kind: 'question', questionId: number, userId: number }
    | { kind: 'answer', questionId: number, userId: number }

export async function queueFarmEmail(email: FarmEmail, waitSeconds = 0): Promise<boolean> {
  try {
    await (waitSeconds > 0 ? job('SendFarmEmail', email).delay(waitSeconds) : job('SendFarmEmail', email)).dispatch()
    return true
  }
  catch (error) {
    log.warn(`[farms/notifications] could not queue ${email.kind}: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/**
 * Email one person about a question: whoever runs the page that it was asked,
 * or whoever asked that it was answered. While they have their notifications
 * snoozed it waits until that ends. The sync queue would wait inside the
 * request that caused it, so there nothing is sent instead.
 */
export async function queueQuestionEmail(kind: 'question' | 'answer', questionId: number, userId: number, now = new Date()): Promise<boolean> {
  const snoozedUntil = getNotificationSnoozeUntil(userId, now)
  if (snoozedUntil && resolveQueueDriver() === 'sync')
    return false
  const wait = snoozedUntil ? Math.ceil((Date.parse(snoozedUntil) - now.getTime()) / 1000) : 0
  return await queueFarmEmail({ kind, questionId, userId }, wait)
}

/** Queue telling the followers about a post. */
export async function queuePostNotices(postId: number): Promise<void> {
  await quietly(`post ${postId} was not queued`, async () => {
    await job('NotifyFarmFollowers', { postId }).dispatch()
  })
}

/** Tell everybody who follows the farm about a post. Returns how many were told. */
export async function notifyFollowers(postId: number): Promise<number> {
  const [post] = await db.unsafe<Row>(`SELECT p.id, p.title, p.farm_profile_id, p.author_user_id, f.slug, f.name FROM farm_posts p JOIN farm_profiles f ON f.id = p.farm_profile_id WHERE p.id = ? AND p.hidden_at IS NULL AND f.status = 'published'`, [postId])
  if (!post)
    return 0
  const followers = await db.selectFrom('farm_follows').select(['user_id']).where('farm_profile_id', '=', Number(post.farm_profile_id)).execute()
  let told = 0
  for (const { user_id } of followers) {
    if (Number(user_id) === Number(post.author_user_id))
      continue
    await tell(Number(user_id), {
      type: 'farm.post',
      text: copy => ({ title: fillPlaceholders(copy.post, { farm: text(post.name) }), body: text(post.title) }),
      href: `/farms/${text(post.slug)}#post-${postId}`,
      sourceKey: `farm.post:${postId}`,
      farmName: text(post.name),
    })
    told++
  }
  return told
}

/** Tell the farm's people about a new review. */
export async function notifyReview(reviewId: number): Promise<void> {
  await quietly(`review ${reviewId}`, async () => {
    const [row] = await db.unsafe<Row>('SELECT r.rating, p.farm_id, p.name, g.name AS product, u.name AS person FROM farm_reviews r JOIN farm_profiles p ON p.id = r.farm_profile_id LEFT JOIN farm_products g ON g.id = r.farm_product_id LEFT JOIN users u ON u.id = r.user_id WHERE r.id = ?', [reviewId])
    if (!row?.farm_id)
      return
    const farmId = Number(row.farm_id)
    for (const { userId } of await holdingNotificationRecipients(farmId, 'profile:write')) {
      await tell(userId, {
        type: 'farm.review',
        text: copy => ({ title: fillPlaceholders(copy.review, { farm: text(row.name) }), body: fillPlaceholders(row.product ? copy.reviewProductBody : copy.reviewBody, { product: text(row.product), person: publicPersonName(row.person) || copy.somebody, rating: Number(row.rating) }) }),
        href: `/dashboard/profile?farm=${farmId}#reviews`,
        sourceKey: `farm.review:${reviewId}`,
        farmId,
        farmName: text(row.name),
      })
    }
  })
}

export async function notifyReviewReply(reviewId: number): Promise<void> {
  await quietly(`reply to review ${reviewId}`, async () => {
    const [row] = await db.unsafe<Row>('SELECT r.user_id, r.reply, r.replied_at, p.slug, p.name FROM farm_reviews r JOIN farm_profiles p ON p.id = r.farm_profile_id WHERE r.id = ?', [reviewId])
    if (row?.reply) {
      await tell(Number(row.user_id), {
        type: 'farm.review_reply',
        text: copy => ({ title: fillPlaceholders(copy.reply, { farm: text(row.name) }), body: text(row.reply).slice(0, 200) }),
        href: `/farms/${text(row.slug)}#review-${reviewId}`,
        sourceKey: `farm.review_reply:${reviewId}:${text(row.replied_at)}`,
        farmName: text(row.name),
      })
    }
  })
}

/** Tell the farm's people that somebody asked something. */
export async function notifyQuestion(questionId: number): Promise<void> {
  await quietly(`question ${questionId}`, async () => {
    const [row] = await db.unsafe<Row>('SELECT q.body, p.farm_id, p.name FROM farm_questions q JOIN farm_profiles p ON p.id = q.farm_profile_id WHERE q.id = ?', [questionId])
    if (!row?.farm_id)
      return
    const farmId = Number(row.farm_id)
    for (const { userId } of await holdingNotificationRecipients(farmId, 'profile:write')) {
      await tell(userId, {
        type: 'farm.question',
        text: copy => ({ title: fillPlaceholders(copy.question, { farm: text(row.name) }), body: text(row.body).slice(0, 200) }),
        href: `/dashboard/profile?farm=${farmId}#questions`,
        sourceKey: `farm.question:${questionId}`,
        farmId,
        farmName: text(row.name),
      })
      if (await isChannelEnabledForUser(userId, 'email', 'operations'))
        await queueQuestionEmail('question', questionId, userId)
    }
  })
}

/** Tell whoever asked that the farm has answered. */
export async function notifyAnswer(questionId: number): Promise<void> {
  await quietly(`answer to question ${questionId}`, async () => {
    const [row] = await db.unsafe<Row>('SELECT q.user_id, q.answer, p.slug, p.name FROM farm_questions q JOIN farm_profiles p ON p.id = q.farm_profile_id WHERE q.id = ?', [questionId])
    if (row?.answer) {
      await tell(Number(row.user_id), {
        type: 'farm.answer',
        text: copy => ({ title: fillPlaceholders(copy.answer, { farm: text(row.name) }), body: text(row.answer).slice(0, 200) }),
        href: `/farms/${text(row.slug)}#question-${questionId}`,
        sourceKey: `farm.answer:${questionId}`,
        farmName: text(row.name),
      })
      if (await isChannelEnabledForUser(Number(row.user_id), 'email', 'operations'))
        await queueQuestionEmail('answer', questionId, Number(row.user_id))
    }
  })
}

/** Tell the claimant how it went, and everybody whose claim fell with it. */
export async function notifyClaimDecided(claimId: number): Promise<void> {
  await quietly(`decision on claim ${claimId}`, async () => {
    const rows = await db.unsafe<Row>(`
      SELECT o.id, o.user_id, o.status, o.target_farm_id, o.decision_note, p.name, p.slug
      FROM farm_claims c JOIN farm_claims o ON o.id = c.id OR (c.status = 'approved' AND o.farm_profile_id = c.farm_profile_id AND o.status = 'rejected' AND o.decided_at = c.decided_at)
      JOIN farm_profiles p ON p.id = o.farm_profile_id WHERE c.id = ?`, [claimId])
    for (const row of rows) {
      if (row.status !== 'approved' && row.status !== 'rejected')
        continue
      const approved = row.status === 'approved'
      await tell(Number(row.user_id), {
        type: 'farm.claim',
        text: copy => ({
          title: fillPlaceholders(approved ? copy.claimApproved : copy.claimRejected, { farm: text(row.name) }),
          body: approved ? copy.claimApprovedBody : text(row.decision_note) || copy.claimRejectedBody,
        }),
        href: approved ? `/dashboard/profile?farm=${Number(row.target_farm_id)}` : `/farms/claim?farm=${text(row.slug)}`,
        sourceKey: `farm.claim:${Number(row.id)}:decided`,
        farmName: text(row.name),
      })
      await queueFarmEmail({ kind: 'claim_decided', claimId: Number(row.id) })
    }
  })
}

/** Tell whoever suggested a farm whether it is listed. */
export async function notifyListingDecided(profileId: number): Promise<void> {
  await quietly(`decision on listing ${profileId}`, async () => {
    const row = await db.selectFrom('farm_profiles').select(['name', 'slug', 'status', 'suggested_by']).where('id', '=', profileId).executeTakeFirst()
    if (!row?.suggested_by || (row.status !== 'published' && row.status !== 'declined'))
      return
    const listed = row.status === 'published'
    await tell(Number(row.suggested_by), {
      type: 'farm.listing',
      text: copy => ({ title: fillPlaceholders(listed ? copy.listed : copy.notListed, { farm: text(row.name) }), body: listed ? copy.listedBody : copy.notListedBody }),
      href: listed ? `/farms/${text(row.slug)}` : '/farms/suggest',
      sourceKey: `farm.listing:${profileId}:${text(row.status)}`,
      farmName: text(row.name),
    })
  })
}

/** Tell those who reported something what came of it, and the farm when something of its was taken down. */
export async function notifyReportsDecided(settled: readonly number[], formerFarmId: number | null): Promise<void> {
  await quietly(`decision on reports ${settled.join(', ')}`, async () => {
    if (settled.length === 0)
      return
    const rows = await db.unsafe<Row>(`SELECT r.*, p.name, p.slug FROM farm_reports r JOIN farm_profiles p ON p.id = r.farm_profile_id WHERE r.id IN (${settled.map(() => '?').join(', ')})`, [...settled])
    for (const row of rows) {
      const upheld = row.status === 'upheld'
      if (row.reporter_user_id != null) {
        await tell(Number(row.reporter_user_id), {
          type: 'farm.report',
          text: copy => ({ title: fillPlaceholders(copy.report, { farm: text(row.name) }), body: upheld ? copy.reportUpheld : copy.reportDismissed }),
          href: '/farms',
          sourceKey: `farm.report:${Number(row.id)}`,
          farmName: text(row.name),
        })
      }
      else if (row.reporter_email) {
        await queueFarmEmail({ kind: 'report_decided', reportId: Number(row.id), locale: siteLocale(row.reporter_locale) })
      }
    }
    const first = rows[0]
    if (first?.status === 'upheld' && formerFarmId) {
      for (const { userId } of await holdingNotificationRecipients(formerFarmId, 'profile:write')) {
        await tell(userId, {
          type: 'farm.removed',
          text: (copy) => {
            const reasons: Record<string, string> = copy.reasons
            const subjects: Record<string, string> = copy.subjects
            return { title: fillPlaceholders(copy.removed, { farm: text(first.name) }), body: fillPlaceholders(copy.removedBody, { what: subjects[text(first.subject)] ?? '', reason: reasons[text(first.reason)] ?? '' }) }
          },
          href: '/contact',
          sourceKey: `farm.removed:${Number(first.id)}`,
          farmId: formerFarmId,
          farmName: text(first.name),
        })
      }
    }
  })
}

/** Tell staff that something waits for them: on the community page, or a farmer who asked for a visit. */
export async function notifyStaff(kind: 'claim' | 'listing' | 'report' | 'visit', id: number, farmName: string): Promise<void> {
  await quietly(`staff notice for ${kind} ${id}`, async () => {
    const staff = await db.unsafe<Row>(`SELECT DISTINCT user_roles.user_id FROM user_roles JOIN roles ON roles.id = user_roles.role_id WHERE roles.name IN (${ADMIN_ROLES.map(() => '?').join(', ')})`, [...ADMIN_ROLES])
    for (const { user_id } of staff) {
      await tell(Number(user_id), {
        type: 'farm.staff',
        text: copy => ({ title: { claim: copy.staffClaim, listing: copy.staffListing, report: copy.staffReport, visit: copy.staffVisit }[kind], body: farmName }),
        href: kind === 'visit' ? '/dashboard/requests' : '/dashboard/community',
        sourceKey: `farm.staff:${kind}:${id}`,
        farmName,
      })
    }
  })
}
