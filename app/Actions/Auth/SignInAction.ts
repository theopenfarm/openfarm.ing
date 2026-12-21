import { Action } from '@stacksjs/actions'
import {
  Auth,
  authCookie,
  createTwoFactorChallenge,
  getTwoFactorState,
  passkeySignInRefusal,
  passkeySignInRequired,
  RateLimiter,
  shouldSecureAuthCookie,
} from '@stacksjs/auth'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { isSafeRelativeRedirectPath, localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'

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

    if (!email || !password || email.length > 254 || password.length > MAX_PASSWORD_LENGTH) {
      if (wantsHtml(request))
        return seeOther('/login?e=failed', request)

      return Response.json(
        { success: false, message: 'Email and password are required' },
        { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    if (await RateLimiter.isRateLimited(email)) {
      if (wantsHtml(request))
        return seeOther('/login?e=locked', request)

      return Response.json(
        { success: false, message: 'Too many attempts. Try again later.' },
        { status: 429, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    const decision = await Auth.withVerifiedCredentials({ email, password }, async (authedUser) => {
      const userId = Number(authedUser.id)
      // Always enforce passkey-only policy BEFORE 2FA so TOTP cannot bypass passkey-only accounts.
      if (await passkeySignInRequired(userId))
        return { kind: 'passkey' as const }
      const { enabled: twoFactorEnabled } = await getTwoFactorState(userId)
      if (twoFactorEnabled) {
        return {
          kind: 'challenge' as const,
          token: await createTwoFactorChallenge(userId),
        }
      }

      return {
        kind: 'login' as const,
        result: await Auth.loginUsingId(userId),
      }
    })

    if (!decision) {
      if (wantsHtml(request))
        return seeOther('/login?e=failed', request)

      return Response.json(
        { success: false, message: 'Those details did not match an account' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    if (decision.kind === 'passkey') {
      if (wantsHtml(request))
        return seeOther('/login?e=passkey', request)

      return Response.json(passkeySignInRefusal(), {
        status: 403,
        headers: { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' },
      })
    }

    const rawNext = String(request.get('next') ?? '').trim()
    const safeNext = rawNext && isSafeRelativeRedirectPath(rawNext) && !rawNext.startsWith('/api/')
      ? rawNext
      : '/dashboard'

    if (decision.kind === 'challenge') {
      if (wantsHtml(request)) {
        // The code prompt carries the page sign-in was headed for, so the
        // second factor ends there and not on the dashboard.
        const prompt = safeNext === '/dashboard' ? '/login?e=2fa' : `/login?e=2fa&next=${encodeURIComponent(safeNext)}`
        const headers = new Headers({
          'Location': localizedLocation(prompt, request),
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

    const result = decision.result
    if (!result) {
      if (wantsHtml(request))
        return seeOther('/login?e=failed', request)

      return Response.json(
        { success: false, message: 'Those details did not match an account' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    const csrfHeader = createCsrfCookie(request as unknown as Request)

    if (wantsHtml(request)) {
      const headers = new Headers({
        'Location': localizedLocation(safeNext, request),
        'Cache-Control': 'private, no-store',
        'Vary': 'Cookie',
      })
      headers.append('Set-Cookie', authCookie(String(result.token)))
      headers.append('Set-Cookie', csrfHeader)
      return new Response(null, { status: 303, headers })
    }

    const headers = new Headers({
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
      'Vary': 'Cookie',
    })
    if (isSameOriginRequest(request as unknown as { headers?: Headers, url?: string })) {
      headers.append('Set-Cookie', authCookie(String(result.token)))
      headers.append('Set-Cookie', csrfHeader)
    }
    return new Response(JSON.stringify({ success: true, token: result.token }), { status: 200, headers })
  },
})
