import { Action } from '@stacksjs/actions'
import { clearAuthCookie, revokeToken } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { localizedLocation, wantsHtml } from '../../Support/formResponse'
import { clearImpersonationCookie, endSupportViewForToken, readImpersonationCredential } from '../../Support/impersonation'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { allSessionTokensFromRequest, requestSessionToken, userFromNativeRequest } from '../../Support/session'

/**
 * Sign out.
 *
 * POST-only so a prefetch or image tag on another site cannot sign a farmer
 * out. Revokes every `auth-token` cookie carried on the request (handling
 * duplicate path/domain cookies safely) as well as any `Authorization: Bearer`
 * token before clearing the cookie.
 */
export default new Action({
  name: 'SignOutAction',
  description: 'Sign the current farmer out',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('auth-sign-out', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers }).catch(() => null)
    if (farmer?.id)
      closeHoldingStreamsForUser(Number(farmer.id))

    const reqWithHeaders = request as unknown as { headers?: Headers }
    const impCredential = readImpersonationCredential(reqWithHeaders)
    const parentToken = requestSessionToken(reqWithHeaders)
    if (impCredential && parentToken)
      await endSupportViewForToken(parentToken, impCredential)

    const tokens = allSessionTokensFromRequest(reqWithHeaders)
    for (const token of tokens) {
      try {
        await revokeToken(token)
      }
      catch (error) {
        log.warn(`[SignOutAction] token revocation skipped: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    const cleared = clearAuthCookie()
    const clearedImp = clearImpersonationCookie()
    const rotatedCsrf = createCsrfCookie(request as unknown as Request)

    if (wantsHtml(request)) {
      const headers = new Headers({
        'Location': localizedLocation('/', request),
        'Cache-Control': 'private, no-store',
      })
      headers.append('Set-Cookie', cleared)
      headers.append('Set-Cookie', clearedImp)
      headers.append('Set-Cookie', rotatedCsrf)
      return new Response(null, { status: 303, headers })
    }

    const headers = new Headers({
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
    })
    headers.append('Set-Cookie', cleared)
    headers.append('Set-Cookie', clearedImp)
    headers.append('Set-Cookie', rotatedCsrf)
    return new Response(JSON.stringify({ success: true }), { status: 200, headers })
  },
})
