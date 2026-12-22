import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { holdingForAction, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { securityOverviewFor } from '../../Support/security/incidents'
import { measuredReadiness } from '../../Support/security/measured-readiness'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/security/readiness-drill`
 *
 * Runs a non-disruptive cyber-physical readiness & chaos drill across the
 * holding's UPS, failover comms, fence energiser baseline, privacy mask digest,
 * SORA permit expiry, and TPM2/OTA attestation status.
 */
export default new Action({
  name: 'SecurityReadinessDrillAction',
  description: 'Run a silent cyber-physical security readiness and failover drill',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-readiness-drill', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'security:read')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const overview = await securityOverviewFor(Number(farm.id))
    const report = measuredReadiness(overview)

    if (wantsHtml(request))
      return seeOther(withFarmQuery(`/dashboard/security?ok=drill&score=${report.score ?? ''}`, Number(farm.id)), request)

    return Response.json({ ok: true, data: report }, { headers: PRIVATE_JSON })
  },
})
