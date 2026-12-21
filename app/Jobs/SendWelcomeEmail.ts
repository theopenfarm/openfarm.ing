import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { sendWelcomeEmail } from '../Mail/AccountEmails'
import { siteLocale } from '../Support/translations'

export default new Job({
  name: 'SendWelcomeEmail',
  description: 'Send a welcome email to a new user',
  queue: 'emails',
  tries: 3,
  backoff: 60,
  timeout: 30,

  /** `locale` is the language of the page the account was made on; English when it is missing. */
  async handle(payload: { email: string, name: string, locale?: string }) {
    const email = String(payload?.email ?? '').trim().toLowerCase()
    const name = String(payload?.name ?? '').trim()

    if (!email) {
      log.warn('[job] SendWelcomeEmail: no email provided')
      return
    }

    // Throws when the provider refuses or cannot be reached, so the queue
    // retries the job instead of logging a welcome that never went out.
    await sendWelcomeEmail({ to: email, name, locale: siteLocale(payload?.locale) })

    // The address is personal data, and the mail log already has it.
    log.info('[job] Welcome email sent')
  },
})
