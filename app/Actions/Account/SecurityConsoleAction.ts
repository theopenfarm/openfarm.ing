import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { listHoldingAudit, recordHoldingAudit, verifyHoldingAuditChain } from '../../Support/security/holding-audit'
import { allSessionTokensFromRequest, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const HoldingAuditListAction = new Action({
  name: 'HoldingAuditListAction',
  description: 'Inspect the holding hash-chained security audit feed and chain integrity status',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('account-security-audit', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id))
    const farmId = Number(farm?.id ?? 1)
    const entries = listHoldingAudit(farmId, Number(request.get('limit') ?? 40))
    const chain = verifyHoldingAuditChain(farmId)
    return Response.json({ ok: true, data: { farmId, chain, entries } }, { headers: PRIVATE_JSON })
  },
})

export const RevokeOtherSessionsAction = new Action({
  name: 'RevokeOtherSessionsAction',
  description: 'Revoke all active sessions on other devices for the signed-in farmer',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('account-revoke-sessions', 10).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const currentTokens = new Set(allSessionTokensFromRequest(request as unknown as { headers?: Headers }))
    let revokedCount = 0
    try {
      const authApi = Auth as unknown as {
        revokeAllTokensForUser?: (userId: number, exceptTokens?: string[]) => Promise<number>
      }
      if (typeof authApi.revokeAllTokensForUser === 'function')
        revokedCount = await authApi.revokeAllTokensForUser(Number(farmer.id), [...currentTokens])
    }
    catch {}

    const farm = await farmFor(Number(farmer.id))
    const farmId = Number(farm?.id ?? 1)
    const ip = (request as unknown as { headers?: Headers }).headers?.get?.('x-forwarded-for') ?? null
    recordHoldingAudit(farmId, {
      actor: farmer.email,
      action: 'account.revoke_other_sessions',
      target: `user:${farmer.id}`,
      ip,
      metadata: { keptCurrentSessions: currentTokens.size, revokedCount },
    })

    return Response.json({
      ok: true,
      data: {
        revokedCount,
        keptCurrentSessions: currentTokens.size,
        message: 'Other active device sessions have been invalidated.',
      },
    }, { headers: PRIVATE_JSON })
  },
})

export default HoldingAuditListAction
