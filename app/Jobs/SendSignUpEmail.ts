import { findAuthUserRowByEmail } from '@stacksjs/auth'
import { Job } from '@stacksjs/queue'
import { sendAccountExistsEmail } from '../Mail/AccountEmails'
import { sendAddressConfirmation } from '../Support/address-confirmation'
import { opsKvGet, opsKvSet } from '../Support/sqlite-kv'
import { siteLocale } from '../Support/translations'

const NS_NOTICE = 'auth:account_exists_notice'
const NOTICE_SECONDS = 60 * 60

/**
 * What a sign-up mails. The page answers the same for a new address and for
 * one that already has an account; only the inbox tells them apart. A new
 * account gets the link that confirms its address. An existing one is told
 * that somebody tried, and how to get in, at most once an hour.
 */
export default new Job({
  name: 'SendSignUpEmail',
  description: 'Email the confirmation link for a new account, or tell an existing one that somebody signed up with its address',
  queue: 'emails',
  tries: 3,
  backoff: 60,
  timeout: 30,

  async handle(payload: { email: string, created: boolean, locale?: string }) {
    const account = await findAuthUserRowByEmail(payload.email)
    if (!account)
      return

    if (payload.created) {
      await sendAddressConfirmation(Number(account.id), siteLocale(payload.locale))
      return
    }

    const key = String(account.id)
    if (opsKvGet(NS_NOTICE, key) !== null)
      return
    await sendAccountExistsEmail({ to: String(account.email), locale: siteLocale(payload.locale) })
    opsKvSet(NS_NOTICE, key, true, NOTICE_SECONDS)
  },
})
