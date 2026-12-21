import { createUnsubscribeToken, verifyUnsubscribeToken } from '@stacksjs/email'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import type { SiteLocale } from './translations'
import { inTransaction } from './transaction'

/**
 * Confirmed (double) opt-in for the waitlist and newsletter.
 *
 * A signup is stored as `pending` and gets one email with a confirmation link.
 * Only the link's owner can confirm, so nobody can sign up somebody else's
 * address: until it is confirmed, the address gets no other mail, is not sent
 * to CommsHQ, and is deleted once the link has expired.
 *
 * The link carries a token signed with APP_KEY by @stacksjs/email's signer,
 * under its own scope. Unsubscribe links use the same signer under another
 * scope, so neither kind of link can stand in for the other.
 *
 * Unsubscribing sets the subscriber's status rather than adding the address
 * to the mail suppression list: the list is strict, so it would also stop a
 * farmer's password resets and account mail.
 */

export const CONFIRM_SCOPE = 'newsletter-confirm'
export const UNSUBSCRIBE_SCOPE = 'newsletter-unsubscribe'

/** How long the confirmation link works, and so how long a pending signup is kept. */
export const CONFIRM_TTL_DAYS = 7

/**
 * A second signup for a pending address sends the confirmation again, but not
 * more often than this, so the form cannot be used to flood somebody else's
 * inbox with confirmation requests.
 */
export const CONFIRM_RESEND_MINUTES = 15

/**
 * Unsubscribe links in newsletter mail outlive the framework's 30-day default:
 * a reader who opens an old email a season later still has to be able to leave.
 */
export const UNSUBSCRIBE_TTL_DAYS = 400

const DAY_SECONDS = 24 * 60 * 60

/** The address a signed token was issued for under `scope`, or null when it is not a valid, current one. */
function emailFromToken(token: unknown, scope: string): string | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048)
    return null
  const result = verifyUnsubscribeToken(token)
  return result.valid && result.scope === scope && result.email ? result.email : null
}

/** The signed token for an address's confirmation link. */
export function newsletterConfirmToken(email: string): string {
  return createUnsubscribeToken(email, CONFIRM_TTL_DAYS * DAY_SECONDS, CONFIRM_SCOPE)
}

/** The address a confirmation token was issued for, or null. */
export function emailFromConfirmToken(token: unknown): string | null {
  return emailFromToken(token, CONFIRM_SCOPE)
}

/** The signed token for an address's unsubscribe links. */
export function newsletterUnsubscribeToken(email: string): string {
  return createUnsubscribeToken(email, UNSUBSCRIBE_TTL_DAYS * DAY_SECONDS, UNSUBSCRIBE_SCOPE)
}

/** The address an unsubscribe token was issued for, or null. */
export function emailFromUnsubscribeToken(token: unknown): string | null {
  return emailFromToken(token, UNSUBSCRIBE_SCOPE)
}

/**
 * The links an email carries to leave the list: `page`, in the reader's
 * language, asks before it unsubscribes, because mail scanners open every
 * link; `oneClick` is the RFC 8058 List-Unsubscribe target, which unsubscribes
 * on the POST a mail client sends from its own unsubscribe button.
 */
export function newsletterUnsubscribeLinks(email: string, appUrl: string, locale: SiteLocale): { page: string, oneClick: string } {
  const token = encodeURIComponent(newsletterUnsubscribeToken(email))
  const pagesUrl = locale === 'en' ? appUrl : `${appUrl}/${locale}`
  return {
    page: `${pagesUrl}/unsubscribe?token=${token}`,
    oneClick: `${appUrl}/api/email/unsubscribe?token=${token}`,
  }
}

export type SignupOutcome = 'request' | 'quiet'

/**
 * Record a signup and say whether to send a confirmation request.
 *
 * A new address, or one that unsubscribed earlier, becomes `pending` and gets
 * a request. A pending one gets it again once {@link CONFIRM_RESEND_MINUTES}
 * have passed since the last. A subscribed or bounced address gets nothing,
 * and the caller answers the same way in every case, so the form does not
 * reveal who is on the list.
 */
export async function recordNewsletterSignup(email: string, source: string, now: Date = new Date()): Promise<SignupOutcome> {
  const at = sqlTimestamp(now)
  return await inTransaction(async (trx) => {
    const existing = await trx
      .selectFrom('subscribers')
      .where('email', '=', email)
      .select(['id', 'status', 'created_at', 'updated_at'])
      .executeTakeFirst() as { id: number, status: string, created_at: string | null, updated_at: string | null } | undefined

    if (!existing) {
      const created = await trx.insertInto('subscribers').values({ email, status: 'pending', source, created_at: at, updated_at: at }).returningAll().executeTakeFirst() as { id: number } | undefined
      await trx.insertInto('subscriber_emails').values({ email, source, subscriber_id: created?.id ?? null, created_at: at }).execute()
      return 'request'
    }

    if (existing.status === 'unsubscribed') {
      await trx.updateTable('subscribers').set({ status: 'pending', source, updated_at: at }).where('id', '=', existing.id).execute()
      return 'request'
    }

    if (existing.status === 'pending') {
      const last = parseStoredTimestamp(existing.updated_at ?? existing.created_at)
      if (last !== null && now.getTime() - last < CONFIRM_RESEND_MINUTES * 60 * 1000)
        return 'quiet'
      await trx.updateTable('subscribers').set({ updated_at: at }).where('id', '=', existing.id).execute()
      return 'request'
    }

    return 'quiet'
  }, sqliteWriteOptions())
}

export type ConfirmOutcome =
  | { status: 'confirmed', source: string }
  | { status: 'already' }
  | { status: 'unknown' }

/** SQLite's CURRENT_TIMESTAMP form, which the table's defaults use. */
function sqlTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

/**
 * Confirm a pending signup and record the consent, in one transaction so a
 * subscriber is never active without its consent record.
 *
 * `already` for an address that is already confirmed, so a second click is
 * harmless; `unknown` when there is no pending signup for it, for instance
 * because it unsubscribed in the meantime or the pending row was purged.
 */
export async function confirmNewsletterSignup(email: string, locale: SiteLocale, now: Date = new Date()): Promise<ConfirmOutcome> {
  return await inTransaction(async (trx) => {
    const subscriber = await trx
      .selectFrom('subscribers')
      .where('email', '=', email)
      .select(['id', 'status', 'source', 'created_at', 'updated_at'])
      .executeTakeFirst() as { id: number, status: string, source: string | null, created_at: string | null, updated_at: string | null } | undefined

    if (!subscriber)
      return { status: 'unknown' }
    if (subscriber.status === 'subscribed')
      return { status: 'already' }
    if (subscriber.status !== 'pending')
      return { status: 'unknown' }

    const at = sqlTimestamp(now)
    await trx
      .updateTable('subscribers')
      .set({ status: 'subscribed', updated_at: at })
      .where('id', '=', subscriber.id)
      .execute()

    const source = subscriber.source || 'homepage'
    await trx
      .insertInto('newsletter_consents')
      .values({
        email,
        source,
        locale,
        // The request this confirms: the last one sent, which a repeated
        // signup moves forward.
        requested_at: subscriber.updated_at || subscriber.created_at || at,
        confirmed_at: at,
        created_at: at,
      })
      .execute()

    return { status: 'confirmed', source }
  }, sqliteWriteOptions())
}

export type UnsubscribeOutcome = 'unsubscribed' | 'already'

/**
 * Take an address off the list. `already` when it was not on it, so a second
 * click, or a link for an address that never confirmed, is harmless. A pending
 * signup is withdrawn too: its confirmation link stops working.
 */
export async function unsubscribeNewsletter(email: string, now: Date = new Date()): Promise<UnsubscribeOutcome> {
  return await inTransaction(async (trx) => {
    const subscriber = await trx
      .selectFrom('subscribers')
      .where('email', '=', email)
      .select(['id', 'status'])
      .executeTakeFirst() as { id: number, status: string } | undefined

    if (!subscriber || (subscriber.status !== 'subscribed' && subscriber.status !== 'pending'))
      return 'already'

    await trx.updateTable('subscribers').set({ status: 'unsubscribed', updated_at: sqlTimestamp(now) }).where('id', '=', subscriber.id).execute()
    return 'unsubscribed'
  }, sqliteWriteOptions())
}

/**
 * Milliseconds for a stored timestamp. Rows written by the column default
 * hold SQLite's `2026-12-20 14:52:10` (UTC, no zone) and rows written by the
 * ORM may hold ISO 8601 with a zone, so both are read here.
 */
export function parseStoredTimestamp(value: string | null | undefined): number | null {
  const text = String(value ?? '').trim()
  if (!text)
    return null
  const iso = text.replace(' ', 'T')
  const ms = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : `${iso}Z`)
  return Number.isFinite(ms) ? ms : null
}

/**
 * Delete signups that were never confirmed once the last link sent for them
 * has expired, with the signup log rows for the same addresses. Returns how
 * many were deleted.
 */
/** Lapsed signups read and deleted per statement by the purge. */
const PURGE_BATCH = 400

export async function purgeUnconfirmedSignups(now: Date = new Date()): Promise<number> {
  const cutoff = now.getTime() - CONFIRM_TTL_DAYS * DAY_SECONDS * 1000
  // Read and delete in one write transaction, so a signup renewed meanwhile
  // (its link re-sent, updated_at moved on) is seen as renewed and kept. The
  // rows go in batches, keeping each statement well under SQLite's limit on
  // bound parameters however many signups have lapsed.
  return inTransaction(async (trx) => {
    let purged = 0
    let afterId = 0
    for (;;) {
      const pending = await trx
        .selectFrom('subscribers')
        .where('status', '=', 'pending')
        .where('id', '>', afterId)
        .select(['id', 'email', 'created_at', 'updated_at'])
        .orderBy('id', 'asc')
        .limit(PURGE_BATCH)
        .execute() as { id: number, email: string, created_at: string | null, updated_at: string | null }[]
      if (pending.length === 0)
        break
      afterId = Number(pending.at(-1)!.id)

      const expired = pending.filter((row) => {
        const requested = parseStoredTimestamp(row.updated_at ?? row.created_at)
        return requested !== null && requested < cutoff
      })
      if (expired.length === 0)
        continue
      await trx.deleteFrom('subscriber_emails').where('email', 'in', expired.map(row => row.email)).execute()
      const deleted = await trx.deleteFrom('subscribers')
        .where('id', 'in', expired.map(row => row.id))
        .where('status', '=', 'pending')
        .returning(['id'])
        .execute()
      purged += deleted.length
    }
    return purged
  }, sqliteWriteOptions())
}
