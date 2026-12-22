import { Action } from '@stacksjs/actions'
import { holdingForAction } from '../../Support/holding-request'
import { securityOverviewFor } from '../../Support/security/incidents'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export default new Action({
  name: 'SecurityOverviewAction',
  description: 'Return farm perimeter zones, sensors, fused security incidents, permits, and delivery passes',
  method: 'GET',

  async handle(request: RequestInstance) {
    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'security:read')
    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_JSON, ...apiKey.quotaHeaders } })
      const overview = await securityOverviewFor(apiKey.farmId)
      return Response.json({ ok: true, farm: { id: apiKey.farmId }, data: overview }, { headers: { ...PRIVATE_JSON, ...apiKey.quotaHeaders } })
    }

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'security:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })

    const overview = await securityOverviewFor(access.farm.id)
    return Response.json({ ok: true, farm: access.farm, data: overview }, { headers: PRIVATE_JSON })
  },
})
