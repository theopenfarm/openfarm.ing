import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { auditHoldingAction, holdingForAction, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { updateSecurityPermit } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'
import { wallTimeToIso } from '../../Support/local-time'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export default new Action({
  name: 'SecurityPermitUpdateAction',
  description: 'Record SORA night-aviation permit, GDPR signage, DPIA, and GewO §34a control-room settings',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-permit-update', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const primary = access.farm

    // A field the request leaves out keeps its saved value; one sent as "no" is a no.
    const flag = (key: string) => {
      const value = request.get(key)
      return value === undefined || value === null ? undefined : [true, 'true', '1', 'on'].includes(value as string | boolean)
    }
    const text = (key: string) => {
      const value = request.get(key)
      return value === undefined || value === null ? undefined : String(value).trim().slice(0, 2048)
    }

    // The console sends a calendar day: the permit runs to the end of it on the holding's clock.
    const enteredExpiry = text('sora_expires_at')
    const rawExpires = enteredExpiry && /^\d{4}-\d{2}-\d{2}$/.test(enteredExpiry)
      ? (wallTimeToIso(enteredExpiry, { hour: 23, minute: 59, second: 59 }) ?? 'invalid')
      : enteredExpiry
    const seconds = text('auto_escalate_seconds')
    if (rawExpires && !Number.isFinite(Date.parse(rawExpires))) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/security?farm=${primary.id}&e=permit`, request)
        : Response.json({ ok: false, message: 'sora_expires_at must be a valid ISO date string.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const permit = {
      soraPermitRef: text('sora_permit_ref'),
      soraExpiresAt: rawExpires,
      nightStrobeVerified: flag('night_strobe_verified'),
      gdprSignageVerified: flag('gdpr_signage_verified'),
      dpiaCompleted: flag('dpia_completed'),
      controlRoomProvider: text('control_room_provider'),
      controlRoomWebhookUrl: text('control_room_webhook_url'),
      removeControlRoom: flag('control_room_remove'),
      autoEscalateSeconds: seconds === undefined ? undefined : Number(seconds || Number.NaN),
    }
    const result = await updateSecurityPermit(primary.id, permit)

    if (!result.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/security?farm=${primary.id}&e=permit`, request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    // The trail names the fields that were sent. The webhook address can carry a
    // token, so it says only that one was set or removed; an empty one changes nothing.
    const { controlRoomWebhookUrl, removeControlRoom, ...sent } = permit
    const controlRoomWebhook = controlRoomWebhookUrl ? 'set' : removeControlRoom ? 'cleared' : undefined
    auditHoldingAction(request, farmer, primary.id, {
      action: 'security.permit_updated',
      target: `farm:${primary.id}`,
      metadata: Object.fromEntries(Object.entries({ ...sent, controlRoomWebhook }).filter(([, value]) => value !== undefined)),
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/security?farm=${primary.id}&ok=permit`, request)

    return Response.json({ ok: true }, { headers: PRIVATE_JSON })
  },
})
