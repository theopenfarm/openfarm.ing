import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { auditHoldingAction, holdingsForAction, refuseHolding, wholeHoldingIds } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { visibleIncidentId } from '../../Support/security/duress'
import { respondToIncident } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export default new Action({
  name: 'SecurityIncidentRespondAction',
  description: 'Acknowledge, dismiss with feedback, activate yard floodlights/siren, verify by drone/rover, or escalate an incident',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-incident-respond', 120).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    // Owners, co-managers (security:write) and the night watch (security:respond) answer incidents.
    const access = await holdingsForAction(request, farmer, { any: ['security:respond', 'security:write'] })
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const farmSuffix = access.requestedFarmId ? `&farm=${access.requestedFarmId}` : ''
    const incidentId = holdingId(request.getParam('id') ?? request.get('incident_id'))
    if (incidentId === null)
      return wantsHtml(request) ? seeOther(`/dashboard/security?e=incident${farmSuffix}`, request) : Response.json({ ok: false, message: 'Invalid incident ID.' }, { status: 422, headers: PRIVATE_JSON })

    const action = String(request.get('action') ?? 'acknowledge').trim().toLowerCase()
    const result = await respondToIncident(wholeHoldingIds(access.reach), await visibleIncidentId(incidentId), action, Number(farmer.id), {
      feedbackLabel: String(request.get('feedback_label') ?? ''),
      note: String(request.get('note') ?? ''),
    })

    if (!result.ok) {
      const code = 'code' in result ? result.code : result.status === 409 ? 'incident_closed' : 'incident'
      return wantsHtml(request) ? seeOther(`/dashboard/security?e=${code}${farmSuffix}`, request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })
    }

    const { farmId, ...answer } = result
    auditHoldingAction(request, farmer, farmId, {
      action: 'security.incident_response',
      target: `incident:${result.id}`,
      metadata: { response: result.action, status: result.status },
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/security?ok=responded${farmSuffix}`, request)

    return Response.json(answer, { headers: PRIVATE_JSON })
  },
})
