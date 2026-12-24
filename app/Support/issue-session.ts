import { Auth, authCookieForBrowserSession, resolveBrowserSessionPolicy } from '@stacksjs/auth'
import { passwordChangePending } from '@stacksjs/auth/password-change'
import { createCsrfCookie } from '@stacksjs/router'
import { passwordChangePage, wantsHtml } from './formResponse'
import { isSameOriginRequest } from './sameOrigin'

/**
 * Starting a session once someone has proved who they are.
 *
 * A browser on this site gets one HttpOnly cookie that lasts as long as
 * `config.auth.browserSession` allows and ends sooner when unused. Every other
 * client (the native app, a script) gets a short-lived access token and a
 * refresh token to exchange at `POST /api/auth/refresh`.
 */
export interface IssuedSession {
  token: string
  refreshToken: string | null
  /** Seconds the token is good for. */
  expiresIn: number
  browser: boolean
  /** Somebody else chose the password: nothing but choosing a new one works yet. */
  passwordChangeRequired: boolean
}

type SessionRequest = RequestInstance & { headers?: Headers, url?: string }

/** One of this site's own pages, by the headers a browser always sends and a native client never does. */
function fromOurPages(request: SessionRequest): boolean {
  if (wantsHtml(request))
    return true
  const named = request.headers?.get?.('origin') || request.headers?.get?.('referer') || request.headers?.get?.('sec-fetch-site')
  return Boolean(named) && isSameOriginRequest(request)
}

/** Null when the account cannot sign in (deleted or disabled). */
export async function issueSession(userId: number, request: RequestInstance): Promise<IssuedSession | null> {
  const browser = fromOurPages(request as SessionRequest)
  const policy = resolveBrowserSessionPolicy(false)
  const issued = await Auth.loginUsingId(userId, browser
    ? { name: 'browser-session', expiresInMinutes: policy.expiresInMinutes, withRefreshToken: policy.withRefreshToken }
    : { name: 'api-client' })
  if (!issued?.token)
    return null
  return {
    token: String(issued.token),
    refreshToken: issued.refreshToken ? String(issued.refreshToken) : null,
    expiresIn: Number(issued.expiresIn),
    browser,
    passwordChangeRequired: await passwordChangePending(userId),
  }
}

/** Where a session starts: the page it was headed for, after the person has a password of their own. */
export function sessionStart(session: IssuedSession, next: string): string {
  return session.passwordChangeRequired ? passwordChangePage(next) : next || '/dashboard'
}

/** The cookies that sign a browser in, with a fresh CSRF token. None for other clients. */
export function sessionCookies(session: IssuedSession, request: RequestInstance): string[] {
  return session.browser
    ? [authCookieForBrowserSession(session.token, session.expiresIn), createCsrfCookie(request as unknown as Request)]
    : []
}

/** What a JSON client is told about its session. */
export function sessionBody(session: IssuedSession): { token: string, expires_in: number, refresh_token?: string, password_change_required?: true } {
  return {
    token: session.token,
    expires_in: session.expiresIn,
    ...(session.refreshToken ? { refresh_token: session.refreshToken } : {}),
    ...(session.passwordChangeRequired ? { password_change_required: true } : {}),
  }
}
