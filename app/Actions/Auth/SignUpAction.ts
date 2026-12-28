import { Action } from '@stacksjs/actions'
import { Auth, findAuthUserRowByEmail, PasswordPolicyError, register } from '@stacksjs/auth'
import { dispatch } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import SendSignUpEmailJob from '../../Jobs/SendSignUpEmail'
import { rememberAccountLocale, requestLocale } from '../../Support/account-preferences'
import { seeOther, signInTarget, signUpPage, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { rememberSignUpTarget } from '../../Support/sign-up-target'

const MAX_PASSWORD_LENGTH = 128

const NEUTRAL_MESSAGE = 'Check your email. A new account gets a link to confirm its address; an address that already has one is told how to sign in.'

/**
 * Create an account from the site's own form.
 *
 * The answer is the same whether or not the address already has an account,
 * so the form cannot be used to learn who farms here. The email that follows
 * tells the owner of the address which it was (`SendSignUpEmail`).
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
    const next = signInTarget(request.get('next'))

    if (!name || name.length < 2 || name.length > 160 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      if (wantsHtml(request))
        return seeOther(signUpPage(next, 'invalid'), request)

      return Response.json(
        { success: false, message: 'A valid name and email are required' },
        { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    if (password.length < 8 || password.length > MAX_PASSWORD_LENGTH) {
      if (wantsHtml(request))
        return seeOther(signUpPage(next, 'weak'), request)

      return Response.json(
        { success: false, message: 'Passwords must be between 8 and 128 characters' },
        { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    const locale = requestLocale(request)
    const created = await createAccount({ email, password, name })
    if (created === 'weak' || created === 'invalid') {
      if (wantsHtml(request))
        return seeOther(signUpPage(next, created), request)

      return Response.json(
        { success: false, message: created === 'weak' ? 'That password is too easy to guess. Choose another.' : 'A valid name and email are required' },
        { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    await SendSignUpEmailJob.dispatch({ email, created: created !== 'exists', locale })
    if (created !== 'exists') {
      await rememberAccountLocale(created.id, locale)
      rememberSignUpTarget(created.id, next)
      void Promise.resolve(dispatch('user:registered', { id: created.id, email, to: email, name, locale })).catch((err) => {
        log.warn(`[SignUpAction] welcome event dispatch failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    }

    if (wantsHtml(request))
      return seeOther(`/login?ok=check_email${next ? `&next=${encodeURIComponent(next)}` : ''}`, request)

    return Response.json({ success: true, message: NEUTRAL_MESSAGE }, { status: 202, headers: { 'Cache-Control': 'private, no-store' } })
  },
})

/**
 * Create the account, or say why not. `register()` hashes the password before
 * it looks for the address, so both take as long. Its session is dropped: the
 * answer may not depend on whether there is one.
 */
async function createAccount(fields: { email: string, password: string, name: string }): Promise<{ id: number } | 'exists' | 'weak' | 'invalid'> {
  let token: string
  try {
    token = String((await register(fields)).token)
  }
  catch (error) {
    if (error instanceof PasswordPolicyError)
      return 'weak'
    const status = Number((error as { status?: number })?.status)
    if (status !== 409 && status !== 422)
      throw error
    return await accountId(fields.email) === null ? 'invalid' : 'exists'
  }
  await Auth.revokeToken(token)
  const id = await accountId(fields.email)
  if (id === null)
    throw new Error('The new account could not be read back.')
  return { id }
}

async function accountId(email: string): Promise<number | null> {
  const row = await findAuthUserRowByEmail(email)
  return row?.id == null ? null : Number(row.id)
}
