import { Action } from '@stacksjs/actions'
import { normalizeAuthEmail, passwordResets, RateLimiter } from '@stacksjs/auth'
import { db } from '@stacksjs/database/runtime'
import { rateLimit } from '@stacksjs/router'
import { composePasswordChangedEmail } from '../../Mail/AccountEmails'
import { requestLocale } from '../../Support/account-preferences'
import { lockedForSeconds } from '../../Support/auth-throttle'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { withOwnWording } from '../../Support/framework-mail'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'

const MIN_PASSWORD_LENGTH = 8
const MAX_PASSWORD_LENGTH = 128

/**
 * Choose a new password from the link in the reset email.
 *
 * The token is single use and expires (`config.auth.passwordReset.expire`).
 * An unknown address and a bad or spent token fail the same way, so the form
 * says nothing about which accounts exist. Answers a browser form post with a
 * redirect and a `fetch` caller with JSON.
 */
export default new Action({
  name: 'ResetPasswordAction',
  description: 'Set a new password from a reset link',
  method: 'POST',

  async handle(request: RequestInstance) {
    const html = wantsHtml(request)
    if (html && !isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('password-reset', 20).per('minute')

    const token = String(request.get('token') ?? '').trim()
    const rawEmail = String(request.get('email') ?? '').trim()
    const password = String(request.get('password') ?? '')
    const confirmation = String(request.get('password_confirmation') ?? '')
    const back = (reason: string) => `/reset-password?token=${encodeURIComponent(token)}&email=${encodeURIComponent(rawEmail)}&e=${reason}`

    const refuse = (reason: string, status: number, message: string): Response => html
      ? seeOther(back(reason), request)
      : Response.json({ success: false, message }, { status, headers: { 'Cache-Control': 'private, no-store' } })

    if (!token || !rawEmail || rawEmail.length > 254)
      return refuse('link', 400, 'This reset link is not valid')
    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH)
      return refuse('length', 422, `Choose a password of ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters`)
    if (password !== confirmation)
      return refuse('mismatch', 422, 'The two passwords do not match')

    const email = normalizeAuthEmail(rawEmail)
    const key = `password_reset_attempt:${email}`
    const retryAfter = await lockedForSeconds(key)
    if (retryAfter > 0) {
      const refusal = refuse('locked', 429, 'Too many attempts. Try again later.')
      refusal.headers.set('Retry-After', String(retryAfter))
      return refusal
    }

    // In the language of the page, like the email with the link.
    const result = await withOwnWording(() => composePasswordChangedEmail(requestLocale(request)), () => passwordResets(email).resetPassword(token, password))
    if (!result.success) {
      // A password the policy refused is not a bad link: the link still
      // works, so it does not count toward the limit.
      if (result.reason === 'password-policy')
        return refuse('policy', 422, result.message ?? 'Choose a stronger password')
      await RateLimiter.recordFailedAttempt(key)
      return refuse('link', 400, 'This reset link is not valid or has expired')
    }

    // The reset ended every session. A live stream one of them had open ends with it.
    const user = await db.primary.selectFrom('users').where('email', '=', email).select(['id']).executeTakeFirst() as { id?: number } | undefined
    if (user?.id)
      closeHoldingStreamsForUser(Number(user.id))

    await RateLimiter.resetAttempts(key)
    if (html)
      return seeOther('/login?reset=1', request)
    return Response.json({ success: true, message: 'Your password has been changed' }, { headers: { 'Cache-Control': 'private, no-store' } })
  },
})
