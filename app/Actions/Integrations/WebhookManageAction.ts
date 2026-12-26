import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { savedAccountLocale } from '../../Support/account-preferences'
import { accessibleFarmsFor, farmFor, hasHoldingScopePermission } from '../../Support/dashboard'
import { holdingForAction, holdingsForAction, ownedHoldingForAction, refuseHolding } from '../../Support/holding-request'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import {
  controlRoomSigningSecret,
  DEFAULT_WEBHOOK_EVENTS,
  deleteHoldingWebhook,
  listWebhookReceiptsForFarm,
  listWebhooksForFarm,
  registerHoldingWebhook,
  resumeHoldingWebhook,
  rotateHoldingWebhookSecret,
  testHoldingWebhook,
  validateOutboundWebhookDns,
} from '../../Support/integrations/webhooks'
import { stashSecretForReveal } from '../../Support/integrations/secret-reveal'
import { getAlertRoutingRule, isEmailAddress, saveAlertRoutingRule } from '../../Support/notifications/alert-routing'
import { alertChannelsFor } from '../../Support/notifications/alerts'
import { createHoldingSseResponse, sessionHashOf, streamViewFor } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { allSessionTokensFromRequest, currentSessionTokenId, userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'
import { siteLocale } from '../../Support/translations'

/** Who the audit log names for a change made here. */
function auditActor(farmer: { id?: unknown, email?: unknown }): string {
  return String(farmer.email ?? '') || `user:${String(farmer.id)}`
}

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const HoldingStreamAction = new Action({
  name: 'HoldingStreamAction',
  description: 'Authenticated holding-scoped Server-Sent Events (SSE) live operations stream',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('holding-sse', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    // Everybody who works on the holding may listen; what each hears follows their role.
    const access = await holdingsForAction(request, farmer, { any: ['security:read', 'herding:read', 'flights:read', 'fields:read', 'lone_worker:self'] })
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const farm = access.reach[0]!
    const holding = (await accessibleFarmsFor(Number(farmer.id), farmer.email, Boolean(farmer.emailVerified))).find(item => item.id === farm.id)
    // Access that ended between the two reads.
    if (!holding)
      return Response.json({ ok: false, message: 'No holding in scope for this account.' }, { status: 403, headers: PRIVATE_JSON })

    const headers = (request as unknown as { headers?: Headers }).headers
    const lastEventId = headers?.get?.('last-event-id') ?? String(request.get('lastEventId') ?? '')
    const primaryToken = allSessionTokensFromRequest(request as unknown as { headers?: Headers })[0]
    const sessionHash = primaryToken ? sessionHashOf(primaryToken) : undefined
    // The token that signed this request in, so ending that session ends its stream.
    const tokenId = await currentSessionTokenId(Number(farmer.id), request as unknown as { headers?: Headers })
    return createHoldingSseResponse(farm.id, {
      lastEventId: lastEventId || null,
      signal: (request as unknown as { signal?: AbortSignal }).signal,
      userId: Number(farmer.id),
      tokenId,
      sessionHash,
      // A support view's stream ends with the view.
      ...(farmer.impersonation ? { maxDurationMs: Math.max(1000, farmer.impersonation.expiresAt - Date.now()) } : {}),
      viewOf: streamViewFor({ userId: Number(farmer.id), email: String(farmer.email ?? ''), locale: siteLocale(request.get('lang') ?? await savedAccountLocale(Number(farmer.id))) }, scope => scope === null ? holding.accessVia === 'owner' : hasHoldingScopePermission(holding, scope)),
    })
  },
})

export const WebhookIndexAction = new Action({
  name: 'WebhookIndexAction',
  description: 'List outbound webhooks, recent delivery receipts, and alert routing rules for an owned holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('webhook-index', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'webhooks:manage')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { farm } = access

    // The deputy's contact details stay with the owner, as on the page.
    const isOwner = Boolean(await farmFor(Number(farmer.id), farm.id))
    return Response.json({
      ok: true,
      farmId: farm.id,
      webhooks: listWebhooksForFarm(farm.id),
      receipts: listWebhookReceiptsForFarm(farm.id),
      ...(isOwner ? { alertRouting: getAlertRoutingRule(farm.id), alertChannels: await alertChannelsFor(farm.id) } : {}),
    }, { headers: PRIVATE_JSON })
  },
})

export const WebhookCreateAction = new Action({
  name: 'WebhookCreateAction',
  description: 'Register an SSRF-guarded signed HTTPS outbound webhook on an owned holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('webhook-create', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'webhooks:manage')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard/integrations?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const rawEvents = request.get('events')
    const events = Array.isArray(rawEvents)
      ? rawEvents.map(String)
      : String(rawEvents ?? DEFAULT_WEBHOOK_EVENTS.join(',')).split(',').map(s => s.trim()).filter(Boolean)

    const targetUrl = String(request.get('url') ?? '')
    const dnsCheck = await validateOutboundWebhookDns(targetUrl)
    if (!dnsCheck.safe) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/integrations?farm=${farm.id}&e=webhook`, request)
        : Response.json({ ok: false, error: dnsCheck.reason ?? 'Webhook destination failed SSRF/DNS safety check.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const result = registerHoldingWebhook({
      farmId: farm.id,
      label: String(request.get('label') ?? 'Control room webhook'),
      url: targetUrl,
      events,
      actor: auditActor(farmer),
      userId: Number(farmer.id),
    })

    if (!result.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/integrations?farm=${farm.id}&e=webhook`, request) : Response.json(result, { status: 422, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=webhook_created&reveal=${stashSecretForReveal(farm.id, Number(farmer.id), 'webhook_created', result.secret)}`, request)

    return Response.json({ ok: true, id: result.subscription.id, secret: result.secret }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const WebhookTestAction = new Action({
  name: 'WebhookTestAction',
  description: 'Test, resume, rotate the secret of, or delete an owned webhook',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('webhook-test', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'webhooks:manage')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard/integrations?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const op = String(request.get('op') ?? 'ping').trim().toLowerCase()
    const subId = String(request.getParam('id') ?? request.get('webhook_id') ?? '').trim()

    if (op === 'rotate') {
      const res = rotateHoldingWebhookSecret(farm.id, subId, auditActor(farmer))
      if (wantsHtml(request)) {
        // Without JavaScript the new secret is shown once on the page the
        // redirect lands on; the receiver needs it to verify signatures.
        return seeOther(res.ok
          ? `/dashboard/integrations?farm=${farm.id}&ok=webhook_rotated&reveal=${stashSecretForReveal(farm.id, Number(farmer.id), 'webhook_rotated', res.secret)}`
          : `/dashboard/integrations?farm=${farm.id}&e=webhook`, request)
      }
      return Response.json(res, { status: res.ok ? 200 : 404, headers: PRIVATE_JSON })
    }

    if (op === 'delete') {
      const ok = deleteHoldingWebhook(farm.id, subId, auditActor(farmer))
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&${ok ? 'ok=webhook_deleted' : 'e=webhook'}`, request)
      return Response.json({ ok }, { status: ok ? 200 : 404, headers: PRIVATE_JSON })
    }

    if (op === 'resume') {
      const ok = resumeHoldingWebhook(farm.id, subId, auditActor(farmer), Number(farmer.id))
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&${ok ? 'ok=webhook_resumed' : 'e=webhook'}`, request)
      return Response.json({ ok }, { status: ok ? 200 : 404, headers: PRIVATE_JSON })
    }

    if (op !== 'ping')
      return wantsHtml(request) ? seeOther(`/dashboard/integrations?farm=${farm.id}&e=webhook`, request) : Response.json({ ok: false, error: 'Unknown webhook operation.' }, { status: 422, headers: PRIVATE_JSON })

    const live = ['1', 'true'].includes(String(request.get('live') ?? '').trim().toLowerCase())
    const result = await testHoldingWebhook(farm.id, subId, { live })
    if (wantsHtml(request))
      return seeOther(`/dashboard/integrations?farm=${farm.id}&${result.ok && result.sent ? 'ok=webhook_tested' : 'e=webhook_test'}`, request)
    const status = result.ok ? 200 : 'status' in result ? result.status : result.sent ? 502 : 422
    return Response.json(result, { status, headers: PRIVATE_JSON })
  },
})

export const AlertRoutingUpdateAction = new Action({
  name: 'AlertRoutingUpdateAction',
  description: 'Save the quiet hours, deputy, escalation delay and email language of an owned holding\'s alerts',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('alert-routing', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await ownedHoldingForAction(request, farmer)
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard/integrations?e=noholding', PRIVATE_JSON)
    const { farm } = access

    if (String(request.get('op') ?? '') === 'control_room_secret') {
      const confirm = requireRecentConfirmation(request, Number(farmer.id), `/dashboard/integrations?farm=${farm.id}`, PRIVATE_JSON)
      if (confirm)
        return confirm
      const secret = controlRoomSigningSecret(farm.id)
      recordHoldingAudit(farm.id, { actor: auditActor(farmer), action: 'control_room.secret_revealed', target: `farm:${farm.id}`, outcome: 'allow' })
      return wantsHtml(request)
        ? seeOther(`/dashboard/integrations?farm=${farm.id}&reveal=${stashSecretForReveal(farm.id, Number(farmer.id), 'control_room', secret)}`, request)
        : Response.json({ ok: true, secret }, { headers: PRIVATE_JSON })
    }

    // A field the request leaves out keeps its saved value.
    const current = getAlertRoutingRule(farm.id)
    const field = (name: string, saved: string) => String(request.get(name) ?? saved).trim()
    const quietHoursStart = field('quiet_start', current.quietHoursStart)
    const quietHoursEnd = field('quiet_end', current.quietHoursEnd)
    const deputyEmail = field('deputy_email', current.deputyEmail).toLowerCase()
    const deputyPhone = field('deputy_phone', current.deputyPhone).slice(0, 60)
    const escalateAfterMinutes = Number(field('escalate_minutes', String(current.escalateAfterMinutes)) || Number.NaN)
    const locale = field('locale', current.locale ?? '')
    const hhmm = /^(?:[01]\d|2[0-3]):[0-5]\d$/

    const refuse = (code: string, message: string) => wantsHtml(request)
      ? seeOther(`/dashboard/integrations?farm=${farm.id}&e=${code}`, request)
      : Response.json({ ok: false, message }, { status: 422, headers: PRIVATE_JSON })
    if (deputyEmail && !isEmailAddress(deputyEmail))
      return refuse('deputy', 'The deputy needs an email address: alerts are sent by email, not by SMS or phone.')
    if (!hhmm.test(quietHoursStart) || !hhmm.test(quietHoursEnd) || !Number.isInteger(escalateAfterMinutes) || escalateAfterMinutes < 1 || escalateAfterMinutes > 60)
      return refuse('routing', 'Quiet hours need HH:MM times and the escalation delay must be 1 to 60 whole minutes.')
    if (locale && siteLocale(locale) !== locale)
      return refuse('routing', 'The email language must be en, de or nl.')

    const saved = saveAlertRoutingRule({
      farmId: farm.id,
      quietHoursStart,
      quietHoursEnd,
      deputyEmail,
      deputyPhone,
      escalateAfterMinutes,
      locale: locale ? siteLocale(locale) : null,
    })
    recordHoldingAudit(farm.id, {
      actor: auditActor(farmer),
      action: 'alert_routing.updated',
      target: `farm:${farm.id}`,
      outcome: 'allow',
      // Which settings changed; the log does not repeat the deputy's contact details.
      metadata: { changed: (Object.keys(saved) as Array<keyof typeof saved>).filter(key => saved[key] !== current[key]) },
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=routing_saved`, request)

    return Response.json({ ok: true, data: saved }, { headers: PRIVATE_JSON })
  },
})

export default WebhookIndexAction
