import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { fanOutSecurityEvent } from '../../Listeners/FanOutSecurityIncident'
import { accessibleFarmsFor, hasHoldingScopePermission } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { emergencyHaltHolding } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

/**
 * Fleet-wide Emergency Halt ("Kill Switch").
 *
 * Accepts Bearer tokens (desktop/iOS) or same-origin session cookies and is
 * generously rate-limited so a farmer pressing halt in an emergency is never
 * refused.
 */
export default new Action({
  name: 'EmergencyHaltAction',
  description: 'Immediately abort all active herding moves, cancel scheduled flights, and pause automated capabilities',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('emergency-halt', 240).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    // Owners and every team role granted `emergency:halt` (the night watch,
    // for one) may halt; a requested holding narrows the halt to that one.
    const holdings = await accessibleFarmsFor(Number(farmer.id), farmer.email, farmer.emailVerified)
    const haltable = holdings.filter(h => hasHoldingScopePermission(h, 'emergency:halt')).map(h => h.id)
    const requestedFarmId = holdingId(request.get('farm_id') ?? request.get('farm'))
    const redirectFarmId = requestedFarmId && haltable.includes(requestedFarmId) ? requestedFarmId : null
    const farmIds = requestedFarmId ? (redirectFarmId ? [redirectFarmId] : []) : haltable
    // With no reason typed, the stop is recorded as the halt's own code, which
    // the console says in the reader's language.
    const reason = String(request.get('reason') ?? '').trim().slice(0, 300) || 'emergency_halt'
    const result = await emergencyHaltHolding(farmIds, Number(farmer.id), reason)

    if (!result.ok)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=halt', redirectFarmId), request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    for (const farmId of farmIds) {
      recordHoldingAudit(farmId, {
        actor: farmer.email || `user:${farmer.id}`,
        action: 'fleet.emergency_halt',
        target: `farm:${farmId}`,
        outcome: 'warn',
        metadata: { reason, abortedMoves: result.abortedMoves, cancelledFlights: result.cancelledFlights },
      })
      void fanOutSecurityEvent('emergency.halt', {
        farmId,
        userId: Number(farmer.id),
        reason,
        abortedMoves: result.abortedMoves,
        cancelledFlights: result.cancelledFlights,
      })
    }

    if (wantsHtml(request))
      return seeOther(withFarmQuery('/dashboard/security?ok=halt', redirectFarmId), request)

    return Response.json(result, { headers: PRIVATE_JSON })
  },
})
