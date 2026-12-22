import { Action } from '@stacksjs/actions'
import { refreshToken } from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' }

/**
 * `POST /api/auth/refresh`
 *
 * Exchanges the refresh token a native or API client was given at sign-in for
 * a new access token and a new refresh token. Each refresh token works once,
 * and none works after a sign-out, a password change or the end of the
 * session (`config.auth.sessionLifetime`). Browsers do not use this: their
 * cookie carries the whole session.
 */
export default new Action({
  name: 'RefreshSessionAction',
  description: 'Exchange a refresh token for a new access token',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('auth-refresh', 60).per('minute')

    const presented = request.get('refresh_token') as unknown
    if (typeof presented !== 'string' || presented.length === 0 || presented.length > 256)
      return Response.json({ success: false, message: 'Send the refresh_token from sign-in.' }, { status: 422, headers: PRIVATE_JSON })

    try {
      const renewed = await refreshToken(presented)
      return Response.json({
        success: true,
        token: renewed.plainTextToken,
        refresh_token: renewed.refreshToken,
        expires_in: renewed.expiresIn,
      }, { headers: PRIVATE_JSON })
    }
    catch (error) {
      if (Number((error as { status?: number })?.status) !== 401)
        throw error
      return Response.json({ success: false, message: 'This session has ended. Sign in again.' }, { status: 401, headers: PRIVATE_JSON })
    }
  },
})
