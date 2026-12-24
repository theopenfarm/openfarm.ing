import { Action } from '@stacksjs/actions'
import {
  Auth,
  confirmTwoFactorSetup,
  disableTwoFactor,
  generateTwoFactorRecoveryCodes,
} from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { auditHoldingAction } from '../../Support/holding-request'
import type { CredentialCheck } from '../../Support/reauthenticate'
import { lockedForSeconds } from '../../Support/auth-throttle'
import { checkPassword, checkSecondFactor, isSecondFactorCode, readSecondFactorCode } from '../../Support/reauthenticate'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requestSessionToken, revokeOtherSessions, userFromNativeRequest } from '../../Support/session'
import { opsKvSet } from '../../Support/sqlite-kv'
import { checkStands, releaseCheck } from '../../Support/step-up'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * Recovery codes waiting to be shown once on the setup page, keyed
 * `<userId>:codes`. The page takes them on its first render after enabling.
 */
export const NS_2FA_RECOVERY_REVEAL = 'two_factor_recovery_reveal'
const RECOVERY_REVEAL_SECONDS = 600

/** Sign out every other device, keeping this one; when this one cannot be told apart, sign out every session. */
async function endOtherSessions(userId: number, request: RequestInstance): Promise<void> {
  if (!(await revokeOtherSessions(userId, request as unknown as { headers?: Headers }))) {
    await Auth.revokeAllTokens(userId)
    closeHoldingStreamsForUser(userId)
  }
}

type Refusal = 'invalid_code' | 'password' | 'mismatch' | 'expired' | 'locked' | 'unavailable'

const REFUSAL: Record<Refusal, { status: number, message: string }> = {
  invalid_code: { status: 422, message: 'Enter a 6-digit authenticator code, or a recovery code.' },
  password: { status: 401, message: 'Confirm your current account password.' },
  mismatch: { status: 422, message: 'That code did not match. Check your authenticator clock and retry.' },
  expired: { status: 409, message: 'Two-factor setup expired; reload the setup page and scan the new QR code.' },
  locked: { status: 429, message: 'Too many attempts; wait 15 minutes and retry.' },
  unavailable: { status: 503, message: 'Two-factor settings could not be changed right now; try again. A code that was accepted is not needed again for five minutes.' },
}

function refuse(request: RequestInstance, reason: Refusal, retryAfter = 0): Response {
  if (wantsHtml(request))
    return seeOther(`/two-factor/setup?e=${reason}`, request)
  const { status, message } = REFUSAL[reason]
  return Response.json({ ok: false, message }, { status, headers: { ...PRIVATE_JSON, ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}) } })
}

/** The refusal for a failed check, or null when it passed. `wrong` is what a wrong or missing value is called here. */
function refusalFor(request: RequestInstance, result: CredentialCheck, wrong: Refusal): Response | null {
  if (result.ok)
    return null
  return result.reason === 'locked' ? refuse(request, 'locked', result.retryAfter) : refuse(request, wrong)
}

/** Run a change that needs the credential store, and answer 503 when that cannot be read or written. */
async function orUnavailable(request: RequestInstance, what: string, work: () => Promise<Response>): Promise<Response> {
  try {
    return await work()
  }
  catch (error) {
    log.error(`[two-factor] ${what} failed: ${error instanceof Error ? error.message : String(error)}`)
    return refuse(request, 'unavailable')
  }
}

async function auditFor(request: RequestInstance, farmer: { id: number, email: string }, action: string, outcome: 'allow' | 'warn'): Promise<void> {
  const farm = await farmFor(farmer.id)
  if (farm?.id)
    auditHoldingAction(request, farmer, Number(farm.id), { action, target: `user:${farmer.id}`, outcome })
}

export const TwoFactorEnableAction = new Action({
  name: 'TwoFactorEnableAction',
  description: 'Verify initial 6-digit TOTP code and enable native two-factor authentication for the signed-in farmer',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('two-factor-enable', 15).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const code = readSecondFactorCode(request)
    if (!/^\d{6,8}$/.test(code))
      return refuse(request, 'invalid_code')

    return orUnavailable(request, 'enable', async () => {
      // The account holder proves it is them before a second factor is bound:
      // otherwise a stolen session could enrol its own authenticator and lock
      // the owner out of sign-in and of deleting the account.
      const userId = farmer.id
      const password = String(request.get('password') ?? request.get('current_password') ?? '')
      const refused = refusalFor(request, await checkPassword(userId, password), 'password')
      if (refused)
        return refused

      const retryAfter = await lockedForSeconds(`2fa:setup:${userId}`)
      if (retryAfter > 0)
        return refuse(request, 'locked', retryAfter)

      // The framework keeps the scanned QR valid across mistyped codes, up to
      // its attempt cap, and issues the recovery codes in the same commit.
      const result = await confirmTwoFactorSetup(userId, code)
      if (!result.enabled) {
        if (result.reason === 'already_enabled')
          return wantsHtml(request) ? seeOther('/two-factor/setup', request) : Response.json({ ok: true, enabled: true }, { headers: PRIVATE_JSON })
        return refuse(request, result.reason === 'missing' ? 'expired' : 'mismatch')
      }

      await endOtherSessions(userId, request)
      await auditFor(request, farmer, 'account.two_factor_enabled', 'allow')

      if (wantsHtml(request)) {
        opsKvSet(NS_2FA_RECOVERY_REVEAL, `${userId}:codes`, result.recoveryCodes, RECOVERY_REVEAL_SECONDS)
        return seeOther('/two-factor/setup?ok=enabled', request)
      }

      return Response.json({ ok: true, enabled: true, recoveryCodes: result.recoveryCodes }, { headers: PRIVATE_JSON })
    })
  },
})

export const TwoFactorDisableAction = new Action({
  name: 'TwoFactorDisableAction',
  description: 'Verify a current authenticator or recovery code and disable two-factor authentication for the signed-in farmer',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('two-factor-disable', 10).per('minute')

    const carrier = request as unknown as { headers: Headers }
    const farmer = await userFromNativeRequest(carrier)
    const token = requestSessionToken(carrier)
    if (!farmer?.id || !token)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const userId = farmer.id
    const code = readSecondFactorCode(request)
    const step = { action: 'disable_two_factor', token } as const

    return orUnavailable(request, 'disable', async () => {
      if (!isSecondFactorCode(code) && !checkStands(step, userId))
        return refuse(request, 'invalid_code')
      // The password first, so a recovery code is not spent on a mistyped one.
      const password = String(request.get('password') ?? request.get('current_password') ?? '')
      const refused = refusalFor(request, await checkPassword(userId, password), 'password')
        ?? refusalFor(request, await checkSecondFactor(userId, code, step), 'mismatch')
      if (refused)
        return refused

      // The other devices first: if that fails, two-factor sign-in is still on and this can be tried again.
      await endOtherSessions(userId, request)
      await disableTwoFactor(userId)
      releaseCheck(step)
      await auditFor(request, farmer, 'account.two_factor_disabled', 'warn')

      const rotatedCsrf = createCsrfCookie(request as unknown as Request)
      if (wantsHtml(request)) {
        const res = seeOther('/two-factor/setup?ok=disabled', request)
        res.headers.append('Set-Cookie', rotatedCsrf)
        return res
      }

      const headers = new Headers(PRIVATE_JSON)
      headers.append('Set-Cookie', rotatedCsrf)
      return Response.json({ ok: true, enabled: false }, { headers })
    })
  },
})

export const TwoFactorRecoveryCodesAction = new Action({
  name: 'TwoFactorRecoveryCodesAction',
  description: 'Replace the recovery codes of the signed-in farmer, after a current code; the old ones stop working',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('two-factor-recovery-codes', 10).per('minute')

    const carrier = request as unknown as { headers: Headers }
    const farmer = await userFromNativeRequest(carrier)
    const token = requestSessionToken(carrier)
    if (!farmer?.id || !token)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const code = readSecondFactorCode(request)
    const step = { action: 'recovery_codes', token } as const

    return orUnavailable(request, 'recovery code change', async () => {
      if (!isSecondFactorCode(code) && !checkStands(step, farmer.id))
        return refuse(request, 'invalid_code')
      const refused = refusalFor(request, await checkSecondFactor(farmer.id, code, step), 'mismatch')
      if (refused)
        return refused
      const recoveryCodes = await generateTwoFactorRecoveryCodes(farmer.id)
      await auditFor(request, farmer, 'account.recovery_codes_replaced', 'allow')
      if (wantsHtml(request))
        opsKvSet(NS_2FA_RECOVERY_REVEAL, `${farmer.id}:codes`, recoveryCodes, RECOVERY_REVEAL_SECONDS)
      // Until here a failure would leave new codes nobody has seen, so the retry stays open.
      releaseCheck(step)

      if (wantsHtml(request))
        return seeOther('/two-factor/setup?ok=codes', request)
      return Response.json({ ok: true, recoveryCodes }, { headers: PRIVATE_JSON })
    })
  },
})

export default TwoFactorEnableAction
