import { Action } from '@stacksjs/actions'
import { authCookie, register } from '@stacksjs/auth'
import { dispatch } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { localePrefixFromRequest, localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'

const MAX_PASSWORD_LENGTH = 128

/**
 * Create an account from the site's own form.
 *
 * Uses `register()` directly and reuses its returned token so bcrypt runs once
 * and no orphaned access token is left behind, rotates the `X-CSRF-Token`
 * cookie, and dispatches `user:registered`.
 */
export default new Action({
  name: 'SignUpAction',
  description: 'Create an account from the site signup form',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (wantsHtml(request) && !isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('sign-up', 10).per('minute')

    const email = String(request.get('email') ?? '').trim().toLowerCase()
    const password = String(request.get('password') ?? '')
    const name = String(request.get('name') ?? '').trim()

    if (!name || name.length < 2 || name.length > 160 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      if (wantsHtml(request))
        return seeOther('/register?e=invalid', request)

      return Response.json(
        { success: false, message: 'A valid name and email are required' },
        { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    if (password.length < 8 || password.length > MAX_PASSWORD_LENGTH) {
      if (wantsHtml(request))
        return seeOther('/register?e=weak', request)

      return Response.json(
        { success: false, message: 'Passwords must be between 8 and 128 characters' },
        { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    let created: { token?: unknown, user?: { id?: number | string, email?: string, name?: string } } | null = null
    try {
      created = await register({ email, password, name }) as any
    }
    catch (error) {
      const status = Number((error as { status?: number, statusCode?: number })?.status
        ?? (error as { statusCode?: number })?.statusCode
        ?? 500)
      const errName = error instanceof Error ? error.name : ''
      const errMsg = error instanceof Error ? error.message.toLowerCase() : ''

      if (status === 409 || status === 422) {
        const reason = errName === 'PasswordPolicyError' || errMsg.includes('password')
          ? 'weak'
          : 'invalid'

        if (wantsHtml(request))
          return seeOther(`/register?e=${reason}`, request)

        return Response.json(
          { success: false, message: 'That account could not be created' },
          { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
        )
      }

      throw error
    }

    void Promise.resolve(dispatch('user:registered', {
      id: created?.user?.id,
      email,
      to: email,
      name,
      // The welcome email goes out in the language of the sign-up page.
      locale: localePrefixFromRequest(request).slice(1) || 'en',
    })).catch((err) => {
      log.warn(`[SignUpAction] welcome event dispatch failed: ${err instanceof Error ? err.message : String(err)}`)
    })

    const token = created?.token ? String(created.token) : ''
    if (!token) {
      if (wantsHtml(request))
        return seeOther('/login', request)

      return Response.json({ success: true, message: 'Account created' }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }

    const csrfHeader = createCsrfCookie(request as unknown as Request)

    if (wantsHtml(request)) {
      const headers = new Headers({
        'Location': localizedLocation('/dashboard', request),
        'Cache-Control': 'private, no-store',
        'Vary': 'Cookie',
      })
      headers.append('Set-Cookie', authCookie(token))
      headers.append('Set-Cookie', csrfHeader)
      return new Response(null, { status: 303, headers })
    }

    const headers = new Headers({
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
      'Vary': 'Cookie',
    })
    if (isSameOriginRequest(request as unknown as { headers?: Headers, url?: string })) {
      headers.append('Set-Cookie', authCookie(token))
      headers.append('Set-Cookie', csrfHeader)
    }
    return new Response(JSON.stringify({ success: true, token }), { status: 201, headers })
  },
})
