import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { setSecurityMode } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export default new Action({
  name: 'SecurityModeAction',
  description: 'Switch the holding security operating mode and Rural Watch opt-in',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-mode', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const primary = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!primary?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const mode = String(request.get('mode') ?? '').trim().toLowerCase()
    const rawWatch = request.get('rural_watch_opt_in')
    const ruralWatch = rawWatch === undefined || rawWatch === null
      ? undefined
      : rawWatch === true || rawWatch === 'true' || rawWatch === '1' || rawWatch === 'on'

    const result = await setSecurityMode(primary.id, mode, ruralWatch)
    if (!result.ok)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=mode', primary.id), request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(withFarmQuery('/dashboard/security?ok=mode', primary.id), request)

    return Response.json({ ok: true, mode: result.mode }, { headers: PRIVATE_JSON })
  },
})
