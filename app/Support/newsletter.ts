import { createUnsubscribeToken, verifyUnsubscribeToken } from '@stacksjs/email'
import type { SiteLocale } from './translations'
import { inTransaction } from './transaction'

/**
 * Leaving the waitlist and newsletter.
 *
 * Every newsletter email carries a token signed for the address with APP_KEY
 * by @stacksjs/email's signer, under its own scope, so a token issued for
 * anything else cannot unsubscribe anybody.
 *
 * Unsubscribing sets the subscriber's status rather than adding the address
 * to the mail suppression list: the list is strict, so it would also stop a
 * farmer's password resets and account mail.
 */

export const UNSUBSCRIBE_SCOPE = 'newsletter-unsubscribe'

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

/** SQLite's CURRENT_TIMESTAMP form, which the table's defaults use. */
function sqlTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

export type UnsubscribeOutcome = 'unsubscribed' | 'already'

/**
 * Take an address off the list. `already` when it was not on it, so a second
 * click is harmless.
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
  })
}
