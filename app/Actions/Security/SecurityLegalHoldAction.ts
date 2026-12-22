import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingsForAction, refuseHolding, wholeHoldingIds } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { setIncidentLegalHold } from '../../Support/security/incidents'
import { resolveTrustedClientIp, userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export default new Action({
  name: 'SecurityLegalHoldAction',
  description: 'Lock or release GDPR Legal Hold on a security incident for police or insurer evidence',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-legal-hold', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const incidentId = holdingId(request.getParam('id') ?? request.get('incident_id'))
    if (incidentId === null)
      return wantsHtml(request) ? seeOther('/dashboard/security?e=hold', request) : Response.json({ ok: false, message: 'Invalid incident ID.' }, { status: 422, headers: PRIVATE_JSON })

    const rawHold = request.get('legal_hold') ?? request.get('hold')
    const normalizedHold = typeof rawHold === 'string' ? rawHold.trim().toLowerCase() : rawHold
    const legalHold = normalizedHold !== false && normalizedHold !== 'false' && normalizedHold !== '0'
    const caseRef = String(request.get('case_ref') ?? '')
    const farmQuery = access.requestedFarmId ? `farm=${access.requestedFarmId}&` : ''

    if (!legalHold) {
      const confirm = requireRecentConfirmation(request, Number(farmer.id), `/dashboard/security${access.requestedFarmId ? `?farm=${access.requestedFarmId}` : ''}`, PRIVATE_JSON)
      if (confirm)
        return confirm
    }

    const result = await setIncidentLegalHold(wholeHoldingIds(access.reach), incidentId, legalHold, caseRef, Number(farmer.id), new Date(), { actor: farmer.email, ip: resolveTrustedClientIp(request) })
    if (!result.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/security?${farmQuery}e=hold`, request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(`/dashboard/security?${farmQuery}ok=${legalHold ? 'locked' : 'unlocked'}`, request)

    return Response.json(result, { headers: PRIVATE_JSON })
  },
})
