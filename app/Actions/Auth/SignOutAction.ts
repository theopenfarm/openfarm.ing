import { Action } from '@stacksjs/actions'
import { clearAuthCookie, revokeToken } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { localizedLocation, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { allSessionTokensFromRequest } from '../../Support/session'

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

    const tokens = allSessionTokensFromRequest(request as unknown as { headers?: Headers })
    for (const token of tokens) {
      try {
        await revokeToken(token)
      }
      catch (error) {
        log.warn(`[SignOutAction] token revocation skipped: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    const cleared = clearAuthCookie()

    if (wantsHtml(request)) {
      return new Response(null, {
        status: 303,
        headers: {
          'Location': localizedLocation('/', request),
          'Cache-Control': 'private, no-store',
          'Set-Cookie': cleared,
        },
      })
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-store',
        'Set-Cookie': cleared,
      },
    })
  },
})
