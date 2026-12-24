import type { EmergencyResponderKind } from '../../Support/security/emergency-pass'
import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import { normalizedAppUrl, seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingForAction, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { createEmergencyResponderPass, EMERGENCY_RESPONDER_KINDS, revokeEmergencyResponderPass, verifyEmergencyResponderPass } from '../../Support/security/emergency-pass'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function trimmed(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max)
}

/** A coordinate the farmer typed, or NaN when the field was left empty. */
function coordinate(value: unknown): number {
  const text = String(value ?? '').trim().replace(',', '.')
  return text === '' ? Number.NaN : Number(text)
}

export const EmergencyPassCreateAction = new Action({
  name: 'EmergencyPassCreateAction',
  description: 'Issue a first-responder pass showing the gate and the site notes the farmer recorded',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('emergency-pass-create', 30).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const responderRaw = trimmed(request.get('responder_kind'), 32).toLowerCase()
    const responderKind = (EMERGENCY_RESPONDER_KINDS as readonly string[]).includes(responderRaw) ? responderRaw as EmergencyResponderKind : null
    const hoursRaw = Number(request.get('valid_hours') ?? 4)
    let created: ReturnType<typeof createEmergencyResponderPass>
    try {
      if (!responderKind)
        throw new RangeError('Choose who the pass is for.')
      created = createEmergencyResponderPass(normalizedAppUrl(env.APP_URL), {
        farmId: farm.id,
        farmName: farm.name,
        responderKind,
        gateLabel: trimmed(request.get('gate_label'), 120),
        gateLat: coordinate(request.get('gate_lat')),
        gateLon: coordinate(request.get('gate_lon')),
        contactName: trimmed(request.get('contact_name'), 80),
        contactPhone: trimmed(request.get('contact_phone'), 40),
        waterSourceNote: trimmed(request.get('water_source_note'), 280),
        chemicalHazardNote: trimmed(request.get('chemical_hazard_note'), 280),
        dockBatteryIsolationNote: trimmed(request.get('dock_isolation_note'), 280),
        ttlSeconds: Number.isFinite(hoursRaw) ? hoursRaw * 3600 : undefined,
      })
    }
    catch (error) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/security?farm=${farm.id}&e=emergency_pass#emergency-pass`, request)
        : Response.json({ ok: false, message: error instanceof Error ? error.message : 'Could not issue the pass.' }, { status: 422, headers: PRIVATE_JSON })
    }

    recordHoldingAudit(farm.id, {
      actor: String(farmer.email ?? farmer.id),
      action: 'security.emergency_pass.create',
      target: `${responderKind}:${created.pass.id}`,
      outcome: 'allow',
      metadata: { gateLabel: created.pass.payload.gateLabel, expiresAt: created.pass.expiresAt },
    })

    // The farmer lands on the pass itself, whose address is the link to hand over.
    if (wantsHtml(request))
      return seeOther(`/emergency/${created.token}`, request)

    return Response.json({ ok: true, data: { url: created.url, token: created.token, id: created.pass.id, expiresAt: created.pass.expiresAt, details: created.pass.payload } }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const EmergencyPassRevokeAction = new Action({
  name: 'EmergencyPassRevokeAction',
  description: 'End a first-responder pass before it expires',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('emergency-pass-revoke', 60).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const passId = String(request.getParam('passId') ?? '').trim()
    const revoked = revokeEmergencyResponderPass(farm.id, passId)
    if (revoked) {
      recordHoldingAudit(farm.id, {
        actor: String(farmer.email ?? farmer.id),
        action: 'security.emergency_pass.revoke',
        target: passId,
        outcome: 'allow',
      })
    }
    if (wantsHtml(request))
      return seeOther(`/dashboard/security?farm=${farm.id}&${revoked ? 'ok' : 'e'}=emergency_pass_revoked#emergency-pass`, request)
    return Response.json({ ok: revoked }, { status: revoked ? 200 : 404, headers: PRIVATE_JSON })
  },
})

const CAPABILITY_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Pragma': 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

export const EmergencyPassShowAction = new Action({
  name: 'EmergencyPassShowAction',
  description: 'Read a first-responder pass without an account',
  method: 'GET',

  async handle(request: RequestInstance) {
    const verified = verifyEmergencyResponderPass(String(request.getParam('token') ?? ''))
    if (!verified.valid)
      return Response.json({ ok: false, message: verified.reason === 'expired' ? 'This pass has expired or was ended.' : 'Invalid pass.' }, { status: 403, headers: CAPABILITY_HEADERS })

    return Response.json({ ok: true, data: { ...verified.pass.payload, expiresAt: verified.pass.expiresAt } }, { headers: CAPABILITY_HEADERS })
  },
})
