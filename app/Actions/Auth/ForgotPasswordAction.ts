import { Action } from '@stacksjs/actions'
import { normalizeAuthEmail, passwordResets, RateLimiter } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { sendPasswordResetEmail } from '../../Mail/AccountEmails'
import { localePrefixFromRequest, seeOther, wantsHtml } from '../../Support/formResponse'
import { siteLocale } from '../../Support/translations'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'

/**
 * Every outcome answers the same, so the form cannot be used to learn which
 * addresses have an account: unknown, known, throttled and a failed send all
 * land on the same page with the same words.
 */
const NEUTRAL_MESSAGE = 'If an account exists for that address, a reset link is on its way.'

/**
 * Ask for a password reset link from the site's own form.
 *
 * The framework issues the single-use token; the app sends the email in the
 * language of the page the request came from, and the link opens the reset
 * page (`config.auth.passwordReset.url`) in that language. Answers a browser
 * form post with a redirect and a `fetch` caller with JSON.
 */
export default new Action({
  name: 'ForgotPasswordAction',
  description: 'Send a password reset link from the site form',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (wantsHtml(request) && !isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('password-forgot', 10).per('minute')

    const raw = String(request.get('email') ?? '').trim()
    if (!raw || raw.length > 254 || !raw.includes('@')) {
      if (wantsHtml(request))
        return seeOther('/forgot-password?e=invalid', request)
      return Response.json({ success: false, message: 'Enter the email address you signed up with' }, { status: 422, headers: { 'Cache-Control': 'private, no-store' } })
    }

    const email = normalizeAuthEmail(raw)
    const key = `password_reset:${email}`
    if (!await RateLimiter.isRateLimited(key)) {
      await RateLimiter.recordFailedAttempt(key)
      try {
        // Sends only when an account exists; the result is deliberately unused.
        const locale = siteLocale(localePrefixFromRequest(request).slice(1))
        await passwordResets(email).sendEmail({ deliver: delivery => sendPasswordResetEmail(delivery, locale) })
      }
      catch (error) {
        log.error('[password-reset] could not send the reset email', error)
      }
    }

    if (wantsHtml(request))
      return seeOther('/forgot-password?sent=1', request)
    return Response.json({ success: true, message: NEUTRAL_MESSAGE }, { headers: { 'Cache-Control': 'private, no-store' } })
  },
})
