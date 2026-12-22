import { createHash } from 'node:crypto'
import { Auth } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor, farmWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { holdingForAction } from '../../Support/holding-request'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import {
  deleteHoldingWebhook,
  dispatchHoldingWebhookEvent,
  getAlertRoutingRule,
  listWebhookReceiptsForFarm,
  listWebhooksForFarm,
  registerHoldingWebhook,
  rotateHoldingWebhookSecret,
  saveAlertRoutingRule,
  validateOutboundWebhookDns,
} from '../../Support/integrations/webhooks'
import { stashSecretForReveal } from '../../Support/integrations/secret-reveal'
import { createHoldingSseResponse } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { allSessionTokensFromRequest, userFromNativeRequest } from '../../Support/session'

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

    const access = await holdingForAction(request, farmer, 'security:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { farm } = access

    const headers = (request as unknown as { headers?: Headers }).headers
    const lastEventId = headers?.get?.('last-event-id') ?? String(request.get('lastEventId') ?? '')
    let tokenId: number | undefined
    const rawTokens = allSessionTokensFromRequest(request as unknown as { headers?: Headers })
    const primaryToken = rawTokens[0]
    const sessionHash = primaryToken ? createHash('sha256').update(primaryToken, 'utf8').digest('hex').slice(0, 24) : undefined
    if (primaryToken && primaryToken.includes('|')) {
      const parsedId = Number.parseInt(primaryToken.slice(0, primaryToken.indexOf('|')), 10)
      if (Number.isSafeInteger(parsedId) && parsedId > 0)
        tokenId = parsedId
    }
    if (tokenId === undefined) {
      try {
        const active = await Auth.currentAccessToken()
        if (active?.id && Number.isSafeInteger(Number(active.id)))
          tokenId = Number(active.id)
      }
      catch {}
    }
    return createHoldingSseResponse(farm.id, {
      lastEventId: lastEventId || null,
      signal: (request as unknown as { signal?: AbortSignal }).signal,
      userId: Number(farmer.id),
      tokenId,
      sessionHash,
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

    const farm = await farmWithScope(farmer, holdingId(request.get('farm_id') ?? request.get('farm')), 'webhooks:manage')
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    return Response.json({
      ok: true,
      farmId: farm.id,
      webhooks: listWebhooksForFarm(farm.id),
      receipts: listWebhookReceiptsForFarm(farm.id),
      alertRouting: getAlertRoutingRule(farm.id),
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

    const farm = await farmWithScope(farmer, holdingId(request.get('farm_id')), 'webhooks:manage')
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard/integrations?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const rawEvents = request.get('events')
    const events = Array.isArray(rawEvents)
      ? rawEvents.map(String)
      : String(rawEvents ?? 'incident.escalated,emergency.halt').split(',').map(s => s.trim()).filter(Boolean)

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
  description: 'Send a signed dry-run or live test ping or rotate secret on an owned webhook',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('webhook-test', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmWithScope(farmer, holdingId(request.get('farm_id')), 'webhooks:manage')
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard/integrations?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const op = String(request.get('op') ?? 'ping').trim().toLowerCase()
    const subId = String(request.getParam('id') ?? request.get('webhook_id') ?? '').trim()

    if (op === 'rotate') {
      const res = rotateHoldingWebhookSecret(farm.id, subId)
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
      const ok = deleteHoldingWebhook(farm.id, subId)
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&${ok ? 'ok=webhook_deleted' : 'e=webhook'}`, request)
      return Response.json({ ok }, { status: ok ? 200 : 404, headers: PRIVATE_JSON })
    }

    const rawLive = request.get('live')
    const isLive = rawLive === true || rawLive === 1 || String(rawLive ?? '').trim().toLowerCase() === '1' || String(rawLive ?? '').trim().toLowerCase() === 'true'
    const receipts = await dispatchHoldingWebhookEvent(farm.id, 'incident.escalated', {
      test: true,
      farmId: farm.id,
      message: 'Signed Open Farming webhook verification ping.',
    }, { dryRun: !isLive, subscriptionId: subId || undefined })

    if (wantsHtml(request))
      return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=webhook_tested`, request)

    return Response.json({ ok: true, receipts }, { headers: PRIVATE_JSON })
  },
})

export const AlertRoutingUpdateAction = new Action({
  name: 'AlertRoutingUpdateAction',
  description: 'Save quiet hours and deputy escalation routing rules for an owned holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('alert-routing', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard/integrations?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const quietStart = String(request.get('quiet_start') ?? '22:00').trim()
    const quietEnd = String(request.get('quiet_end') ?? '06:00').trim()
    const hhmm = /^(?:[01]\d|2[0-3]):[0-5]\d$/
    const tier1Raw = String(request.get('tier1_channel') ?? 'digest').trim().toLowerCase()
    const tier2Raw = String(request.get('tier2_channel') ?? 'push_sms').trim().toLowerCase()
    const escalateRaw = Number(request.get('escalate_minutes') ?? 5)

    if (
      !hhmm.test(quietStart)
      || !hhmm.test(quietEnd)
      || !['digest', 'push', 'webhook'].includes(tier1Raw)
      || !['push_sms', 'webhook'].includes(tier2Raw)
      || !Number.isFinite(escalateRaw) || escalateRaw < 1 || escalateRaw > 60
    ) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/integrations?farm=${farm.id}&e=routing`, request)
        : Response.json({ ok: false, message: 'Invalid quiet-hours (HH:MM), channel, or escalation window (1-60 min).' }, { status: 422, headers: PRIVATE_JSON })
    }

    const saved = saveAlertRoutingRule({
      farmId: farm.id,
      quietHoursStart: quietStart,
      quietHoursEnd: quietEnd,
      tier1Channel: tier1Raw as 'digest' | 'push' | 'webhook',
      tier2Channel: tier2Raw as 'push_sms' | 'webhook',
      tier3BypassQuietHours: true,
      deputyPhoneOrEmail: String(request.get('deputy') ?? '').trim().slice(0, 160),
      escalateAfterMinutes: Math.round(escalateRaw),
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=routing_saved`, request)

    return Response.json({ ok: true, data: saved }, { headers: PRIVATE_JSON })
  },
})

export default WebhookIndexAction
