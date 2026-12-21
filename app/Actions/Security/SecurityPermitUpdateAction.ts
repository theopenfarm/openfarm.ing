import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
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

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const primary = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!primary?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const boolFlag = (key: string) => {
      const val = request.get(key)
      return val === true || val === 'true' || val === '1' || val === 'on'
    }

    const rawDpia = request.get('dpia_completed')
    const rawWebhook = request.get('control_room_webhook_url')
    const rawEscalate = Number(request.get('auto_escalate_seconds') ?? 90)
    // The console sends a calendar day: the permit runs to the end of it on the holding's clock.
    const enteredExpiry = String(request.get('sora_expires_at') ?? '').trim()
    const rawExpires = /^\d{4}-\d{2}-\d{2}$/.test(enteredExpiry)
      ? (wallTimeToIso(enteredExpiry, { hour: 23, minute: 59, second: 59 }) ?? 'invalid')
      : enteredExpiry
    if (!Number.isFinite(rawEscalate) || rawEscalate < 15 || rawEscalate > 600) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/security?farm=${primary.id}&e=permit`, request)
        : Response.json({ ok: false, message: 'auto_escalate_seconds must be a finite number between 15 and 600.' }, { status: 422, headers: PRIVATE_JSON })
    }
    if (rawExpires && !Number.isFinite(Date.parse(rawExpires))) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/security?farm=${primary.id}&e=permit`, request)
        : Response.json({ ok: false, message: 'sora_expires_at must be a valid ISO date string.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const result = await updateSecurityPermit(primary.id, {
      soraPermitRef: String(request.get('sora_permit_ref') ?? '').trim().slice(0, 120),
      soraExpiresAt: rawExpires,
      nightStrobeVerified: boolFlag('night_strobe_verified'),
      gdprSignageVerified: boolFlag('gdpr_signage_verified'),
      ...(rawDpia !== undefined ? { dpiaCompleted: boolFlag('dpia_completed') } : {}),
      controlRoomProvider: String(request.get('control_room_provider') ?? '').trim().slice(0, 120),
      ...(rawWebhook !== undefined ? { controlRoomWebhookUrl: String(rawWebhook).trim() } : {}),
      autoEscalateSeconds: Math.round(rawEscalate),
    })

    if (!result.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/security?farm=${primary.id}&e=permit`, request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(`/dashboard/security?farm=${primary.id}&ok=permit`, request)

    return Response.json({ ok: true }, { headers: PRIVATE_JSON })
  },
})
