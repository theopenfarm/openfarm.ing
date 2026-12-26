import type { SiteLocale } from './translations'
import { db } from '@stacksjs/database'
import { createUnsubscribeToken, verifyUnsubscribeToken } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { localePrefixFromRequest } from './formResponse'
import { UNSUBSCRIBE_TTL_DAYS } from './newsletter'
import { siteLocale } from './translations'

/** What an account chose about its mail. Without a choice: English, with the weekly digest. */
export interface AccountPreferences {
  locale: SiteLocale
  weeklyDigest: boolean
}

const DEFAULTS: AccountPreferences = { locale: 'en', weeklyDigest: true }

/** What an account chose, or the defaults. Throws when that cannot be read. */
export async function accountPreferences(userId: number): Promise<AccountPreferences> {
  const row = await db.selectFrom('account_preferences').select(['locale', 'weekly_digest']).where('user_id', '=', userId).executeTakeFirst()
  return row ? { locale: siteLocale(row.locale), weeklyDigest: Boolean(row.weekly_digest) } : DEFAULTS
}

/** The language an account is used in, or null when it has not chosen one. */
export async function savedAccountLocale(userId: number): Promise<SiteLocale | null> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return null
  const row = await db.selectFrom('account_preferences').select(['locale']).where('user_id', '=', userId).executeTakeFirst()
  return row?.locale ? siteLocale(row.locale) : null
}

/** Store what was chosen; anything not named keeps its value. */
export async function saveAccountPreferences(userId: number, chosen: Partial<AccountPreferences>): Promise<void> {
  const next = { ...await accountPreferences(userId), ...chosen }
  const now = new Date().toISOString()
  const values = { locale: next.locale, weekly_digest: next.weeklyDigest ? 1 : 0, updated_at: now }
  const updated = await db.updateTable('account_preferences').set(values).where('user_id', '=', userId).returning(['id']).executeTakeFirst()
  if (!updated)
    await db.insertInto('account_preferences').values({ ...values, user_id: userId, created_at: now }).execute()
}

/**
 * Take the language of the page an account signs up or in on as its own,
 * unless it has one already. Mail then arrives in it. Sign-in does not depend
 * on it, so a failure is only logged.
 */
export async function rememberAccountLocale(userId: number, locale: SiteLocale): Promise<void> {
  try {
    const known = await db.selectFrom('account_preferences').select(['id']).where('user_id', '=', userId).executeTakeFirst()
    if (!known)
      await saveAccountPreferences(userId, { locale })
  }
  catch (error) {
    log.warn(`[account-preferences] could not remember a language: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The language of the page a request came from. */
export function requestLocale(request: unknown): SiteLocale {
  return siteLocale(localePrefixFromRequest(request).slice(1))
}

/** The digest's own scope, so its link cannot end a newsletter subscription, nor the other way round. */
const DIGEST_SCOPE = 'weekly-digest-unsubscribe'

/**
 * The digest's unsubscribe links: `page` asks before it changes anything,
 * because mail scanners open every link; `oneClick` is the RFC 8058 target a
 * mail client posts to from its own unsubscribe button.
 */
export function digestUnsubscribeLinks(email: string, appUrl: string, locale: SiteLocale): { page: string, oneClick: string } {
  const token = encodeURIComponent(createUnsubscribeToken(email, UNSUBSCRIBE_TTL_DAYS * 86_400, DIGEST_SCOPE))
  return {
    page: `${appUrl}${locale === 'en' ? '' : `/${locale}`}/unsubscribe?token=${token}`,
    oneClick: `${appUrl}/api/email/unsubscribe?token=${token}`,
  }
}

/** The address a digest unsubscribe token was issued for, or null when it is not a valid, current one. */
export function emailFromDigestToken(token: unknown): string | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048)
    return null
  const result = verifyUnsubscribeToken(token)
  return result.valid && result.scope === DIGEST_SCOPE && result.email ? result.email : null
}

/** Stop the digest for the account at `email`. An address no account uses any more gets none anyway. */
export async function unsubscribeDigest(email: string): Promise<void> {
  const account = await db.selectFrom('users').select(['id']).where('email', '=', email.trim().toLowerCase()).executeTakeFirst()
  if (account)
    await saveAccountPreferences(Number(account.id), { weeklyDigest: false })
}
