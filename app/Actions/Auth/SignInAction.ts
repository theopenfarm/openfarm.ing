import { Action } from '@stacksjs/actions'
import {
  Auth,
  createTwoFactorChallenge,
  getTwoFactorState,
  passkeySignInRefusal,
  passkeySignInRequired,
  shouldSecureAuthCookie,
} from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'
import { rememberAccountLocale, requestLocale } from '../../Support/account-preferences'
import { lockedForSeconds } from '../../Support/auth-throttle'
import { localizedLocation, seeOther, signInPage, signInTarget, wantsHtml } from '../../Support/formResponse'
import { issueSession, sessionBody, sessionCookies, sessionStart } from '../../Support/issue-session'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { noteCredentialCheck } from '../../Support/step-up'

const MAX_PASSWORD_LENGTH = 128
const TWO_FACTOR_COOKIE = 'of_2fa_challenge'

function twoFactorChallengeCookie(token: string): string {
  const secure = shouldSecureAuthCookie() ? '; Secure' : ''
  return `${TWO_FACTOR_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=300; HttpOnly; SameSite=Lax${secure}`
}

/**
 * Sign in from the site's own form.
 *
 * Uses `Auth.withVerifiedCredentials()` so 2FA (TOTP) challenges and
 * passkey-only policies are enforced identically to the framework `/auth/*`
 * endpoints, and rotates the `X-CSRF-Token` cookie on every session issuance.
 */
export default new Action({
  name: 'SignInAction',
  description: 'Sign a farmer in from the site login form',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (wantsHtml(request) && !isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('sign-in', 20).per('minute')

    const email = String(request.get('email') ?? '').trim().toLowerCase()
    const password = String(request.get('password') ?? '')
    // A mistyped password asks again without losing the page sign-in was headed for.
    const next = signInTarget(request.get('next'))
    const askAgain = (reason: string): Response => seeOther(signInPage(next, reason), request)

    if (!email || !password || email.length > 254 || password.length > MAX_PASSWORD_LENGTH) {
      if (wantsHtml(request))
        return askAgain('failed')

      return Response.json(
        { success: false, message: 'Email and password are required' },
        { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    const retryAfter = await lockedForSeconds(email)
    if (retryAfter > 0) {
      if (wantsHtml(request))
        return askAgain('locked')

      return Response.json(
        { success: false, message: 'Too many attempts. Your password was not checked. Try again later.' },
        { status: 429, headers: { 'Cache-Control': 'private, no-store', 'Retry-After': String(retryAfter) } },
      )
    }

    const decision = await Auth.withVerifiedCredentials({ email, password }, async (authedUser) => {
      const userId = Number(authedUser.id)
      // Always enforce passkey-only policy BEFORE 2FA so TOTP cannot bypass passkey-only accounts.
      if (await passkeySignInRequired(userId))
        return { kind: 'passkey' as const }
      await rememberAccountLocale(userId, requestLocale(request))
      const { enabled: twoFactorEnabled } = await getTwoFactorState(userId)
      if (twoFactorEnabled) {
        return {
          kind: 'challenge' as const,
          token: await createTwoFactorChallenge(userId),
        }
      }

      return {
        kind: 'login' as const,
        userId,
        session: await issueSession(userId, request),
      }
    })

    if (!decision) {
      if (wantsHtml(request))
        return askAgain('failed')

      return Response.json(
        { success: false, message: 'Those details did not match an account' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    if (decision.kind === 'passkey') {
      if (wantsHtml(request))
        return askAgain('passkey')

      return Response.json(passkeySignInRefusal(), {
        status: 403,
        headers: { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' },
      })
    }

    if (decision.kind === 'challenge') {
      if (wantsHtml(request)) {
        // The code prompt carries the page sign-in was headed for, so the
        // second factor ends there and not on the dashboard.
        const headers = new Headers({
          'Location': localizedLocation(signInPage(next, '2fa'), request),
          'Cache-Control': 'private, no-store',
          'Vary': 'Cookie',
        })
        headers.append('Set-Cookie', twoFactorChallengeCookie(String(decision.token)))
        return new Response(null, { status: 303, headers })
      }

      return Response.json(
        { requires_two_factor: true, challenge_token: decision.token },
        { status: 200, headers: { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' } },
      )
    }

    const { session } = decision
    if (!session) {
      if (wantsHtml(request))
        return askAgain('failed')

      return Response.json(
        { success: false, message: 'Those details did not match an account' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    noteCredentialCheck(session.token, decision.userId)
    const headers = new Headers({ 'Cache-Control': 'private, no-store', 'Vary': 'Cookie' })
    for (const cookie of sessionCookies(session, request))
      headers.append('Set-Cookie', cookie)

    if (wantsHtml(request)) {
      headers.set('Location', localizedLocation(sessionStart(session, next), request))
      return new Response(null, { status: 303, headers })
    }

    return Response.json({ success: true, ...sessionBody(session) }, { headers })
  },
})
