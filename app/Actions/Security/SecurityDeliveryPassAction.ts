import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { holdingForAction, holdingsForAction, refuseHolding, wholeHoldingIds } from '../../Support/holding-request'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { createDeliveryPass, revokeDeliveryPass } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export const SecurityDeliveryPassCreateAction = new Action({
  name: 'SecurityDeliveryPassCreateAction',
  description: 'Register an authorized staff fob, vehicle, guardian dog, or time-window delivery pass',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-pass-create', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const primary = access.farm

    const validHoursRaw = request.get('valid_hours')
    const validHours = validHoursRaw != null && validHoursRaw !== '' ? Number(validHoursRaw) : undefined
    const passInput = {
      label: String(request.get('label') ?? ''),
      kind: String(request.get('kind') ?? 'delivery_pass') as any,
      identifier: String(request.get('identifier') ?? ''),
      gateScope: String(request.get('gate_scope') ?? 'All gates'),
      validHours,
    }

    return await runWithIdempotency({
      scope: `security-pass:${primary.id}`,
      owner: { farmId: primary.id },
      key: readIdempotencyKey(request as unknown as { headers?: Headers | null }),
      payload: passInput,
      ttlSeconds: 600,
      execute: async () => {
        const result = await createDeliveryPass(primary.id, passInput)

        if (!result.ok)
          return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=pass', primary.id), request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

        if (wantsHtml(request))
          return seeOther(withFarmQuery('/dashboard/security?ok=pass', primary.id), request)

        return Response.json({ ok: true, presence: result.presence }, { status: 201, headers: PRIVATE_JSON })
      },
    })
  },
})

export const SecurityDeliveryPassRevokeAction = new Action({
  name: 'SecurityDeliveryPassRevokeAction',
  description: 'Revoke an authorized staff fob, vehicle, or delivery pass',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-pass-revoke', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { requestedFarmId } = access
    const passId = holdingId(request.getParam('id') ?? request.get('pass_id'))
    if (passId === null)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=pass', requestedFarmId), request) : Response.json({ ok: false, message: 'Invalid pass ID.' }, { status: 422, headers: PRIVATE_JSON })

    const result = await revokeDeliveryPass(wholeHoldingIds(access.reach), passId)
    if (!result.ok)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=pass', requestedFarmId), request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(withFarmQuery('/dashboard/security?ok=revoked', requestedFarmId), request)

    return Response.json(result, { headers: PRIVATE_JSON })
  },
})

export default SecurityDeliveryPassCreateAction
