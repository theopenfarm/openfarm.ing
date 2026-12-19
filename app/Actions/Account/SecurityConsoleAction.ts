import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { farmFor, requestedFarmIdFromUrl } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { listHoldingAudit, recordHoldingAudit, verifyHoldingAuditChain } from '../../Support/security/holding-audit'
import { allSessionTokensFromRequest, resolveTrustedClientIp, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

async function resolveVerifiedCurrentTokenId(
  activeTokens: Array<{ id?: number | string, revoked?: boolean }>,
  requestTokens: string[],
): Promise<number | undefined> {
  const isOwnedActive = (id: number): boolean =>
    Number.isSafeInteger(id)
    && id > 0
    && activeTokens.some(t => Number(t.id) === id && !t.revoked)

  try {
    const active = await Auth.currentAccessToken()
    const activeId = Number(active?.id)
    if (isOwnedActive(activeId))
      return activeId
  }
  catch {}

  const authInternal = Auth as unknown as {
    parseToken?: (token: string) => { plainToken: string, encryptedId: string } | null
    decryptTokenId?: (encryptedId: string) => Promise<string | null>
  }
  for (const raw of requestTokens) {
    try {
      const parsed = authInternal.parseToken?.(raw)
      if (!parsed?.encryptedId)
        continue
      const decrypted = await authInternal.decryptTokenId?.(parsed.encryptedId)
      const numericId = Number(decrypted)
      if (isOwnedActive(numericId))
        return numericId
    }
    catch {}
  }

  return undefined
}

export const HoldingAuditListAction = new Action({
  name: 'HoldingAuditListAction',
  description: 'Inspect the holding hash-chained security audit feed and chain integrity status',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('account-security-audit', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const reqFarmId = holdingId(request.get('farm_id') ?? request.get('farm')) ?? requestedFarmIdFromUrl((request as unknown as { url?: string }).url)
    const farm = await farmFor(Number(farmer.id), reqFarmId)
    if (!farm?.id)
      return Response.json({ ok: false, code: 'no_holding', message: 'No holding is associated with this account.' }, { status: 403, headers: PRIVATE_JSON })

    const farmId = Number(farm.id)
    const rawLimit = Number(request.get('limit') ?? 40)
    const entries = listHoldingAudit(farmId, Number.isFinite(rawLimit) ? rawLimit : 40)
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

    const html = wantsHtml(request)
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id) {
      return html
        ? seeOther('/login', request)
        : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    }

    const userId = Number(farmer.id)
    const currentTokens = allSessionTokensFromRequest(request as unknown as { headers?: Headers })
    let revokedCount = 0
    try {
      const before = await Auth.tokens(userId)
      const activeBefore = before.filter(t => !t.revoked).length
      const exceptTokenId = await resolveVerifiedCurrentTokenId(before as Array<{ id?: number | string, revoked?: boolean }>, currentTokens)
      if (!exceptTokenId) {
        return html
          ? seeOther('/account?e=sessions', request)
          : Response.json({ ok: false, message: 'Could not identify current session token; refusing to revoke active session.' }, { status: 409, headers: PRIVATE_JSON })
      }
      await Auth.revokeOtherTokens(userId, { exceptTokenId })
      closeHoldingStreamsForUser(userId, { exceptTokenId })
      const after = await Auth.tokens(userId)
      const activeAfter = after.filter(t => !t.revoked).length
      revokedCount = Math.max(0, activeBefore - activeAfter)
    }
    catch (error) {
      log.error(`[RevokeOtherSessionsAction] failed to revoke other sessions for user ${userId}: ${error instanceof Error ? error.message : String(error)}`)
      return html
        ? seeOther('/account?e=sessions', request)
        : Response.json({ ok: false, message: 'Could not revoke other sessions. Please try again.' }, { status: 500, headers: PRIVATE_JSON })
    }

    const farm = await farmFor(userId)
    if (farm?.id) {
      const ip = resolveTrustedClientIp(request as unknown as { headers?: Headers })
      recordHoldingAudit(Number(farm.id), {
        actor: farmer.email,
        action: 'account.revoke_other_sessions',
        target: `user:${farmer.id}`,
        ip,
        metadata: { keptCurrentSessions: currentTokens.length, revokedCount },
      })
    }

    if (html)
      return seeOther('/account?ok=sessions_revoked', request)

    return Response.json({
      ok: true,
      data: {
        revokedCount,
        keptCurrentSessions: currentTokens.length,
        message: 'Other active device sessions have been invalidated.',
      },
    }, { headers: PRIVATE_JSON })
  },
})

export default HoldingAuditListAction
