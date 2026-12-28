import type { SiteLocale } from './translations'
import { createHmac, randomBytes } from 'node:crypto'
import { greetingName, normalizeAuthEmail } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db, parseSqlDateTime, sqlDateTime } from '@stacksjs/database'
import { sendAddressConfirmationEmail } from '../Mail/AccountEmails'
import { normalizedAppUrl } from './formResponse'

const SPACING_MS = 60_000

/**
 * Mail an account the link that confirms its address, in `locale`.
 *
 * The framework's `sendVerificationEmail()` takes no language and has no
 * `deliver` hook as its password reset does, so the link is issued here: the
 * same row in `email_verifications`, which the framework's `verifyEmail()`
 * checks and uses up. `tests/fixtures/email-verification.ts` follows it all
 * the way, so a framework that stores its tokens differently fails there.
 *
 * A new link replaces the one before. With `spaced`, not within a minute.
 */
export async function sendAddressConfirmation(userId: number, locale: SiteLocale, { spaced = false } = {}): Promise<'sent' | 'wait' | 'confirmed' | 'gone'> {
  const key = config.app.key
  if (typeof key !== 'string' || !key)
    throw new Error('[address-confirmation] APP_KEY is not set, and confirmation links are signed with it')
  const settings = config.auth.emailVerification
  const expireMinutes = settings?.expire ?? 60
  const token = randomBytes(32).toString('hex')

  const account = await db.transaction(async () => {
    const user = await db.selectFrom('users').select(['email', 'name', 'email_verified_at']).where('id', '=', userId).executeTakeFirst()
    if (!user || typeof user.email !== 'string' || !user.email)
      return 'gone' as const
    if (user.email_verified_at)
      return 'confirmed' as const
    if (spaced) {
      const last = await db.selectFrom('email_verifications').select(['created_at']).where('user_id', '=', userId).executeTakeFirst()
      // A time that cannot be read counts as just now.
      if (last && !(Date.now() - (parseSqlDateTime(last.created_at)?.getTime() ?? Number.NaN) >= SPACING_MS))
        return 'wait' as const
    }
    const now = new Date()
    await db.deleteFrom('email_verifications').where('user_id', '=', userId).execute()
    await db.insertInto('email_verifications').values({
      user_id: userId,
      token: createHmac('sha256', key).update(`${userId}:${normalizeAuthEmail(user.email)}:${token}`).digest('hex'),
      expires_at: sqlDateTime(new Date(now.getTime() + expireMinutes * 60_000)),
      created_at: sqlDateTime(now),
    }).execute()
    return { email: user.email, name: greetingName(user.name) ?? '' }
  }, { sqliteMode: 'immediate', retries: 3 })
  if (typeof account === 'string')
    return account

  const path = (settings?.url ?? '/verify-email/{id}/{token}').replace('{id}', String(userId)).replace('{token}', token)
  await sendAddressConfirmationEmail({
    to: account.email,
    name: account.name,
    url: `${normalizedAppUrl(config.app.url)}${path}${locale === 'en' ? '' : `?lang=${locale}`}`,
    expireMinutes,
    locale,
  })
  return 'sent'
}
