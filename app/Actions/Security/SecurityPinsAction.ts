import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { auditHoldingAction, ownedHoldingForAction, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { hashSecurityPin, setHoldingDuressPins } from '../../Support/security/resilience'
import { userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }
const PIN = /^\d{6,12}$/

/**
 * `POST /api/security/pins`: the owner sets both disarm PINs at once.
 *
 * `disarm_pin` is required, `duress_pin` optional, and saving replaces the
 * pair. No answer, page or audit entry says whether there is a duress PIN: a
 * person who forces the owner to disarm must not be able to find out.
 */
export default new Action({
  name: 'SecurityPinsAction',
  description: 'Set the disarm PIN and the optional duress PIN of a holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-pins', 10).per('minute')

    const html = wantsHtml(request)
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return html ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await ownedHoldingForAction(request, farmer)
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const farmId = access.farm.id

    const confirm = requireRecentConfirmation(request, Number(farmer.id), withFarmQuery('/dashboard/security', farmId), PRIVATE_JSON)
    if (confirm)
      return confirm

    const disarm = String(request.get('disarm_pin') ?? '').trim()
    const duress = String(request.get('duress_pin') ?? '').trim()
    if (!PIN.test(disarm) || (duress !== '' && (!PIN.test(duress) || duress === disarm))) {
      return html
        ? seeOther(withFarmQuery('/dashboard/security?e=pins', farmId), request)
        : Response.json({ ok: false, message: 'A PIN is 6 to 12 digits, and the two must differ.' }, { status: 422, headers: PRIVATE_JSON })
    }

    setHoldingDuressPins(farmId, { primaryHash: hashSecurityPin(disarm), duressHash: duress === '' ? null : hashSecurityPin(duress) })
    auditHoldingAction(request, farmer, farmId, { action: 'security.disarm_pin_changed', target: `farm:${farmId}` })

    return html
      ? seeOther(withFarmQuery('/dashboard/security?ok=pins', farmId), request)
      : Response.json({ ok: true }, { headers: PRIVATE_JSON })
  },
})
