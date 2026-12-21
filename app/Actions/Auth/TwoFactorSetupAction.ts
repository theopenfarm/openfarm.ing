import { Action } from '@stacksjs/actions'
import {
  Auth,
  confirmTwoFactorSetup,
  confirmUserPassword,
  disableTwoFactor,
  revokeTwoFactorRecoveryCodes,
  verifyTwoFactorLoginCode,
} from '@stacksjs/auth'
import { db } from '@stacksjs/database/runtime'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { resolveTrustedClientIp, revokeOtherSessions, userFromNativeRequest } from '../../Support/session'
import { opsKvSet } from '../../Support/sqlite-kv'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * Recovery codes waiting to be shown once on the setup page, keyed
 * `<userId>:codes`. The page takes them on its first render after enabling.
 */
export const NS_2FA_RECOVERY_REVEAL = 'two_factor_recovery_reveal'
const RECOVERY_REVEAL_SECONDS = 600

/** Sign out every other device, keeping this one; when this one cannot be told apart, sign out every session. */
async function endOtherSessions(userId: number, request: RequestInstance): Promise<void> {
  if (!(await revokeOtherSessions(userId, request as unknown as { headers?: Headers })))
    await Auth.revokeAllTokens(userId)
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

    const code = String(request.get('code') ?? '').replace(/\s+/g, '')
    if (!/^\d{6,8}$/.test(code)) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=invalid_code', request)
        : Response.json({ ok: false, message: 'Provide a valid 6-digit authenticator code.' }, { status: 422, headers: PRIVATE_JSON })
    }

    // The account holder proves it is them before a second factor is bound:
    // otherwise a stolen session could enrol its own authenticator and lock
    // the owner out of sign-in and of deleting the account.
    const userId = Number(farmer.id)
    const password = String(request.get('password') ?? request.get('current_password') ?? '')
    if (!password || !(await confirmUserPassword(userId, password).catch(() => false))) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=password', request)
        : Response.json({ ok: false, message: 'Confirm your current password to turn on two-factor sign-in.' }, { status: 401, headers: PRIVATE_JSON })
    }

    // The framework keeps the scanned QR valid across mistyped codes, up to
    // its attempt cap, and issues the recovery codes in the same commit.
    let result: Awaited<ReturnType<typeof confirmTwoFactorSetup>>
    try {
      result = await confirmTwoFactorSetup(userId, code)
    }
    catch (error) {
      const status = (error as { statusCode?: number, status?: number })?.statusCode ?? (error as { status?: number })?.status
      const limited = status === 429 || /too many|rate limit/i.test(error instanceof Error ? error.message : '')
      return wantsHtml(request)
        ? seeOther(`/two-factor/setup?e=${limited ? 'locked' : 'unavailable'}`, request)
        : Response.json({ ok: false, message: limited ? 'Too many attempts; wait a few minutes and retry.' : 'Two-factor setup is unavailable right now.' }, { status: limited ? 429 : 503, headers: PRIVATE_JSON })
    }

    if (!result.enabled) {
      if (result.reason === 'already_enabled')
        return wantsHtml(request) ? seeOther('/two-factor/setup', request) : Response.json({ ok: true, enabled: true }, { headers: PRIVATE_JSON })
      const expired = result.reason === 'missing'
      return wantsHtml(request)
        ? seeOther(`/two-factor/setup?e=${expired ? 'expired' : 'mismatch'}`, request)
        : Response.json({ ok: false, message: expired ? 'Two-factor setup expired; reload the setup page and scan the new QR code.' : 'Verification code did not match. Check your authenticator clock and retry.' }, { status: expired ? 409 : 422, headers: PRIVATE_JSON })
    }

    await endOtherSessions(userId, request)
    const farm = await farmFor(userId)
    if (farm?.id) {
      recordHoldingAudit(Number(farm.id), {
        actor: farmer.email,
        action: 'account.two_factor_enabled',
        target: `user:${userId}`,
        ip: resolveTrustedClientIp(request as unknown as { headers?: Headers }),
        outcome: 'allow',
      })
    }

    if (wantsHtml(request)) {
      opsKvSet(NS_2FA_RECOVERY_REVEAL, `${userId}:codes`, result.recoveryCodes, RECOVERY_REVEAL_SECONDS)
      return seeOther('/two-factor/setup?ok=enabled', request)
    }

    return Response.json({ ok: true, enabled: true, recoveryCodes: result.recoveryCodes }, { headers: PRIVATE_JSON })
  },
})

export const TwoFactorDisableAction = new Action({
  name: 'TwoFactorDisableAction',
  description: 'Verify current TOTP code and disable two-factor authentication for the signed-in farmer',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('two-factor-disable', 10).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const userId = Number(farmer.id)
    const code = String(request.get('code') ?? '').replace(/\s+/g, '')
    if (!/^\d{6,8}$/.test(code)) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=invalid_code', request)
        : Response.json({ ok: false, message: 'Enter your current 6-digit authenticator code to disable 2FA.' }, { status: 422, headers: PRIVATE_JSON })
    }

    // Require password re-confirmation when the account has a local password hash configured (fail closed on DB errors).
    let hasPassword = true
    try {
      const userRow = await db.primary.selectFrom('users').where('id', '=', userId).select(['password']).executeTakeFirst() as { password?: string | null } | undefined
      hasPassword = typeof userRow?.password === 'string' && userRow.password.length > 0
    }
    catch {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=unavailable', request)
        : Response.json({ ok: false, message: 'Unable to verify account credentials right now; retry shortly.' }, { status: 503, headers: PRIVATE_JSON })
    }
    if (hasPassword) {
      const suppliedPassword = String(request.get('password') ?? request.get('current_password') ?? '')
      if (!suppliedPassword || !(await confirmUserPassword(userId, suppliedPassword).catch(() => false))) {
        return wantsHtml(request)
          ? seeOther('/two-factor/setup?e=password', request)
          : Response.json({ ok: false, message: 'Current account password confirmation is required to disable 2FA.' }, { status: 401, headers: PRIVATE_JSON })
      }
    }

    const valid = await verifyTwoFactorLoginCode(userId, code).catch(() => false)
    if (!valid) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=mismatch', request)
        : Response.json({ ok: false, message: 'Invalid verification code.' }, { status: 401, headers: PRIVATE_JSON })
    }

    await disableTwoFactor(userId)
    await revokeTwoFactorRecoveryCodes(userId).catch(() => {})
    await endOtherSessions(userId, request)

    const farm = await farmFor(userId)
    if (farm?.id) {
      const ip = resolveTrustedClientIp(request as unknown as { headers?: Headers })
      recordHoldingAudit(Number(farm.id), {
        actor: farmer.email,
        action: 'account.two_factor_disabled',
        target: `user:${userId}`,
        ip,
        outcome: 'warn',
      })
    }

    const rotatedCsrf = createCsrfCookie(request as unknown as Request)
    if (wantsHtml(request)) {
      const res = seeOther('/two-factor/setup?ok=disabled', request)
      res.headers.append('Set-Cookie', rotatedCsrf)
      return res
    }

    const headers = new Headers(PRIVATE_JSON)
    headers.append('Set-Cookie', rotatedCsrf)
    return Response.json({ ok: true, enabled: false }, { headers })
  },
})

export default TwoFactorEnableAction
