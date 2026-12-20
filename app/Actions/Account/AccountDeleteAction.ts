import { Action } from '@stacksjs/actions'
import { clearAuthCookie, confirmUserPassword, getTwoFactorState, verifyTwoFactorLoginCode } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { AccountErasureError, eraseAccount } from '../../Support/account-erasure/erase'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

type Refusal = 'delete_confirm' | 'delete_reauth' | 'delete_unavailable'

const STATUS: Record<Refusal, number> = { delete_confirm: 422, delete_reauth: 401, delete_unavailable: 503 }
const MESSAGE: Record<Refusal, string> = {
  delete_confirm: 'Confirm that you want to delete the account.',
  delete_reauth: 'Enter your password, or your authenticator code when two-factor sign-in is on.',
  delete_unavailable: 'The account could not be deleted right now. Nothing was deleted; try again.',
}

function refuse(request: RequestInstance, reason: Refusal): Response {
  if (wantsHtml(request))
    return seeOther(`/account?e=${reason}#delete-account`, request)
  return Response.json({ ok: false, error: reason, message: MESSAGE[reason] }, { status: STATUS[reason], headers: PRIVATE_JSON })
}

/**
 * Prove it is the account holder at the keyboard, not someone at a signed-in
 * browser: the authenticator code when two-factor sign-in is on (the
 * strongest factor the account has, and the only one an account made through
 * GitHub sign-in knows), otherwise the password.
 */
async function reauthenticated(userId: number, request: RequestInstance): Promise<boolean> {
  const { enabled } = await getTwoFactorState(userId)
  if (enabled) {
    const code = String(request.get('code') ?? '').replace(/\s+/g, '')
    return /^\d{6,8}$/.test(code) && await verifyTwoFactorLoginCode(userId, code).catch(() => false)
  }
  const password = String(request.get('password') ?? '')
  return password.length > 0 && await confirmUserPassword(userId, password).catch(() => false)
}

/**
 * `POST /api/account/delete`
 *
 * GDPR Art. 17: the signed-in account holder deletes their account. Same
 * origin, the framework's double-submit CSRF token, an explicit confirmation
 * and re-authentication are all required before anything is touched.
 * Answers the erasure receipt: what went, and what a law keeps and until when.
 */
export default new Action({
  name: 'AccountDeleteAction',
  description: 'Delete the signed-in account (GDPR Art. 17), keeping only records a law requires',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('account-delete', 10).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    if (String(request.get('confirm') ?? '') !== 'delete')
      return refuse(request, 'delete_confirm')

    const userId = Number(farmer.id)
    let verified = false
    try {
      verified = await reauthenticated(userId, request)
    }
    catch (err) {
      log.error(`[account-delete] re-authentication failed for user ${userId}: ${err instanceof Error ? err.message : String(err)}`)
      return refuse(request, 'delete_unavailable')
    }
    if (!verified)
      return refuse(request, 'delete_reauth')

    let receipt: Awaited<ReturnType<typeof eraseAccount>>
    try {
      receipt = await eraseAccount({ id: userId, email: farmer.email, emailVerified: farmer.emailVerified })
    }
    catch (err) {
      const step = err instanceof AccountErasureError ? err.step : 'database'
      log.error(`[account-delete] erasure of user ${userId} failed at the ${step} step: ${err instanceof Error ? err.message : String(err)}`)
      return refuse(request, 'delete_unavailable')
    }

    const headers = new Headers(PRIVATE_JSON)
    headers.append('Set-Cookie', clearAuthCookie())
    headers.append('Set-Cookie', createCsrfCookie(request as unknown as Request))

    if (wantsHtml(request)) {
      // The receipt carries counts and dates only, nothing that names anyone.
      const params = new URLSearchParams({ ref: receipt.receiptSha256.slice(0, 16) })
      for (const kept of receipt.kept) {
        params.set(kept.category, String(kept.count))
        if (kept.retainUntil)
          params.set(`${kept.category}_until`, kept.retainUntil)
      }
      const redirect = seeOther(`/account/deleted?${params}`, request)
      for (const cookie of headers.getSetCookie())
        redirect.headers.append('Set-Cookie', cookie)
      return redirect
    }

    headers.set('Content-Type', 'application/json')
    return new Response(JSON.stringify({ ok: true, data: receipt }), { status: 200, headers })
  },
})
