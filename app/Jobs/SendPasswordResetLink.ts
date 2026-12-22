import { passwordResets } from '@stacksjs/auth'
import { Job } from '@stacksjs/queue'
import { sendPasswordResetEmail } from '../Mail/AccountEmails'
import { siteLocale } from '../Support/translations'

/**
 * Queued for every address the forgot-password form is given, so the form
 * takes as long for an unknown address as for a farmer's. Only an address with
 * an account gets a link.
 */
export default new Job({
  name: 'SendPasswordResetLink',
  description: 'Email a password reset link, when the address has an account',
  queue: 'emails',
  tries: 3,
  // Longer than `config.auth.passwordReset.throttle`, which would refuse a retry its new link.
  backoff: 90,
  timeout: 30,

  async handle(payload: { email: string, locale?: string }) {
    const locale = siteLocale(payload.locale)
    await passwordResets(payload.email).sendEmail({ deliver: delivery => sendPasswordResetEmail(delivery, locale) })
  },
})
