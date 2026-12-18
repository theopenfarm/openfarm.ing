import { Action } from '@stacksjs/actions'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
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

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return Response.json({ ok: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const requestedFarmId = holdingId(request.get('farm_id'))
    const primary = await farmFor(Number(farmer.id), requestedFarmId)
    if (!primary?.id)
      return Response.json({ ok: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const overview = await securityOverviewFor(primary.id)
    return Response.json({ ok: true, farm: primary, data: overview }, { headers: PRIVATE_JSON })
  },
})
