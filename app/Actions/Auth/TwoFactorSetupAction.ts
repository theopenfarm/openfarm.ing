import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import {
  Auth,
  confirmUserPassword,
  consumePendingTwoFactorSecret,
  disableTwoFactor,
  enableTwoFactor,
  revokeTwoFactorRecoveryCodes,
  stashPendingTwoFactorSecret,
  verifyTwoFactorLoginCode,
} from '@stacksjs/auth'
import { db } from '@stacksjs/database/runtime'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { allSessionTokensFromRequest, resolveTrustedClientIp, userFromNativeRequest } from '../../Support/session'
import { opsKvDelete, opsKvUpdate } from '../../Support/sqlite-kv'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const NS_2FA_ENABLE_TRIES = 'two_factor_enable_tries'
const MAX_ENABLE_ATTEMPTS = 5
const ENABLE_SETUP_WINDOW_SEC = 900

async function revokeOtherUserTokens(userId: number, request: RequestInstance): Promise<void> {
  try {
    const currentTokens = allSessionTokensFromRequest(request as unknown as { headers?: Headers })
    const keepIds = new Set<number>()
    for (const rawToken of currentTokens) {
      const pipe = rawToken.indexOf('|')
      if (pipe > 0) {
        const idNum = Number.parseInt(rawToken.slice(0, pipe), 10)
        if (Number.isSafeInteger(idNum) && idNum > 0)
          keepIds.add(idNum)
      }
    }
    const rows = await db.primary
      .selectFrom('oauth_access_tokens')
      .where('user_id', '=', userId)
      .where('revoked', '=', false)
      .select(['id'])
      .execute() as Array<{ id: number | string }>
    const idsToRevoke = rows
      .map(r => Number(r.id))
      .filter(id => Number.isSafeInteger(id) && id > 0 && !keepIds.has(id))
    if (idsToRevoke.length > 0) {
      await db.primary
        .updateTable('oauth_access_tokens')
        .set({ revoked: true, updated_at: new Date().toISOString() })
        .where('user_id', '=', userId)
        .where('id', 'in', idsToRevoke)
        .execute()
    }
  }
  catch {
    // Fallback if Auth helper exists
    try {
      await (Auth as unknown as { revokeOtherTokens?: (uid: number) => Promise<void> }).revokeOtherTokens?.(userId)
    }
    catch {}
  }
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

    const userId = Number(farmer.id)
    const pendingSecret = await consumePendingTwoFactorSecret(userId).catch(() => null)
    if (!pendingSecret) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=expired', request)
        : Response.json({ ok: false, message: 'Two-factor setup expired; reload the setup page and scan the new QR code.' }, { status: 409, headers: PRIVATE_JSON })
    }

    const secretDigest = createHash('sha256').update(pendingSecret, 'utf8').digest('hex').slice(0, 16)
    const tryKey = `${userId}:${secretDigest}`
    const nowMs = Date.now()
    const attemptState = opsKvUpdate<{ count: number, firstAttemptMs: number }, { count: number, remainingSec: number }>(
      NS_2FA_ENABLE_TRIES,
      tryKey,
      (cur, currentExp) => {
        const firstAttemptMs = cur?.firstAttemptMs ?? nowMs
        const count = (cur?.count ?? 0) + 1
        const expiresAtMs = currentExp ?? (firstAttemptMs + ENABLE_SETUP_WINDOW_SEC * 1000)
        const remainingSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000))
        return {
          value: { count, firstAttemptMs },
          ttlSeconds: cur ? undefined : ENABLE_SETUP_WINDOW_SEC,
          preserveExpiry: Boolean(cur),
          result: { count, remainingSec },
        }
      },
      nowMs,
    )

    if (attemptState.count > MAX_ENABLE_ATTEMPTS || attemptState.remainingSec <= 0) {
      opsKvDelete(NS_2FA_ENABLE_TRIES, tryKey)
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=expired', request)
        : Response.json({ ok: false, message: 'Too many invalid verification attempts; reload the setup page to generate a fresh QR code.' }, { status: 429, headers: PRIVATE_JSON })
    }

    const enabled = await enableTwoFactor(userId, pendingSecret, code).catch(() => false)
    if (!enabled) {
      if (attemptState.count < MAX_ENABLE_ATTEMPTS && attemptState.remainingSec > 10) {
        // Re-stash pending secret using only the remaining original setup TTL (never extending infinitely).
        await stashPendingTwoFactorSecret(userId, pendingSecret, attemptState.remainingSec).catch(() => {})
      }
      else {
        opsKvDelete(NS_2FA_ENABLE_TRIES, tryKey)
      }
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=mismatch', request)
        : Response.json({ ok: false, message: 'Verification code did not match. Check your authenticator clock and retry.' }, { status: 422, headers: PRIVATE_JSON })
    }

    opsKvDelete(NS_2FA_ENABLE_TRIES, tryKey)
    // Revoke all other active sessions/tokens after enabling 2FA while preserving the caller's current token.
    await revokeOtherUserTokens(userId, request)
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

    if (wantsHtml(request))
      return seeOther('/two-factor/setup?ok=enabled', request)

    return Response.json({ ok: true, enabled: true }, { headers: PRIVATE_JSON })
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
    await revokeOtherUserTokens(userId, request)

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
