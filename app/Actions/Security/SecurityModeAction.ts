import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { auditHoldingAction, holdingForAction, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { currentSecurityMode, setSecurityMode } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'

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

    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const primary = access.farm

    const mode = String(request.get('mode') ?? '').trim().toLowerCase()
    const rawWatch = request.get('rural_watch_opt_in')
    const ruralWatch = rawWatch === undefined || rawWatch === null
      ? undefined
      : rawWatch === true || rawWatch === 'true' || rawWatch === '1' || rawWatch === 'on'

    const previous = await currentSecurityMode(primary.id)
    // Ending holiday mode opens an empty property. Arming never asks.
    if (previous === 'away_holiday' && mode !== previous) {
      const confirm = requireRecentConfirmation(request, Number(farmer.id), withFarmQuery('/dashboard/security', primary.id), PRIVATE_JSON)
      if (confirm)
        return confirm
    }
    const result = await setSecurityMode(primary.id, mode, ruralWatch)
    if (!result.ok)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=mode', primary.id), request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    auditHoldingAction(request, farmer, primary.id, {
      action: 'security.mode_changed',
      target: `farm:${primary.id}`,
      metadata: { from: previous, to: result.mode, ...(ruralWatch === undefined ? {} : { ruralWatch }) },
    })

    if (wantsHtml(request))
      return seeOther(withFarmQuery('/dashboard/security?ok=mode', primary.id), request)

    return Response.json({ ok: true, mode: result.mode }, { headers: PRIVATE_JSON })
  },
})
