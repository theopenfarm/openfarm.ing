import { Action } from '@stacksjs/actions'
import {
  consumePendingTwoFactorSecret,
  disableTwoFactor,
  enableTwoFactor,
  revokeTwoFactorRecoveryCodes,
  stashPendingTwoFactorSecret,
  verifyTwoFactorLoginCode,
} from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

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

    const pendingSecret = await consumePendingTwoFactorSecret(Number(farmer.id)).catch(() => null)
    if (!pendingSecret) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=expired', request)
        : Response.json({ ok: false, message: 'Two-factor setup expired; reload the setup page and scan the new QR code.' }, { status: 409, headers: PRIVATE_JSON })
    }

    const enabled = await enableTwoFactor(Number(farmer.id), pendingSecret, code).catch(() => false)
    if (!enabled) {
      // Re-stash pending secret so one mistyped digit does not force a brand-new QR scan.
      await stashPendingTwoFactorSecret(Number(farmer.id), pendingSecret, 600).catch(() => {})
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=mismatch', request)
        : Response.json({ ok: false, message: 'Verification code did not match. Check your authenticator clock and retry.' }, { status: 422, headers: PRIVATE_JSON })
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

    const code = String(request.get('code') ?? '').replace(/\s+/g, '')
    if (!/^\d{6,8}$/.test(code)) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=invalid_code', request)
        : Response.json({ ok: false, message: 'Enter your current 6-digit authenticator code to disable 2FA.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const valid = await verifyTwoFactorLoginCode(Number(farmer.id), code).catch(() => false)
    if (!valid) {
      return wantsHtml(request)
        ? seeOther('/two-factor/setup?e=mismatch', request)
        : Response.json({ ok: false, message: 'Invalid verification code.' }, { status: 401, headers: PRIVATE_JSON })
    }

    await disableTwoFactor(Number(farmer.id))
    await revokeTwoFactorRecoveryCodes(Number(farmer.id)).catch(() => {})

    if (wantsHtml(request))
      return seeOther('/two-factor/setup?ok=disabled', request)

    return Response.json({ ok: true, enabled: false }, { headers: PRIVATE_JSON })
  },
})

export default TwoFactorEnableAction
