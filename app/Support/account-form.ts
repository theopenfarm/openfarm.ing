import type { SignedInFarmer } from './session'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from './dashboard'
import { seeOther, wantsHtml } from './formResponse'
import { isSameOriginRequest, sameOriginRejection } from './sameOrigin'
import { recordHoldingAudit } from './security/holding-audit'
import { resolveTrustedClientIp, userFromNativeRequest } from './session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/** The signed-in person behind an account form, or the answer that refuses the request. */
export async function accountHolder(request: RequestInstance, form: string, perHour: number, who: typeof userFromNativeRequest = userFromNativeRequest): Promise<SignedInFarmer | Response> {
  if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
    return sameOriginRejection()
  await rateLimit(form, perHour).per('hour')
  const farmer = await who(request as unknown as { headers: Headers })
  if (farmer?.id)
    return farmer
  return wantsHtml(request) ? seeOther('/login?next=%2Faccount', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
}

/** Back to the account page with the reason, or the same as JSON. */
export function refuseAccountForm(request: RequestInstance, code: string, status: number, message: string): Response {
  return wantsHtml(request)
    ? seeOther(`/account?e=${code}#your-details`, request)
    : Response.json({ ok: false, code, message }, { status, headers: PRIVATE_JSON })
}

export function acceptAccountForm(request: RequestInstance, code: string, message: string): Response {
  return wantsHtml(request)
    ? seeOther(`/account?ok=${code}#your-details`, request)
    : Response.json({ ok: true, message }, { headers: PRIVATE_JSON })
}

/** Note a change to how the owner signs in, in the log of the holding they own. */
export async function auditAccountChange(request: RequestInstance, farmer: { id: number, email: string }, action: string): Promise<void> {
  const farm = await farmFor(farmer.id)
  if (farm?.id) {
    recordHoldingAudit(Number(farm.id), {
      actor: farmer.email,
      action,
      target: `user:${farmer.id}`,
      ip: resolveTrustedClientIp(request as unknown as { headers?: Headers }),
      outcome: 'allow',
    })
  }
}
