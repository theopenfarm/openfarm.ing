import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { localePrefixFromRequest, normalizedAppUrl, seeOther, wantsHtml } from '../../Support/formResponse'
import { publishHoldingEvent } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import {
  cancelTreeAdoptionForUser,
  createBillingPortalForUser,
  resumeTreeAdoptionForUser,
  startTreeAdoptionSubscription,
  treeBillingStatus,
} from '../../Support/trees/billing'
import {
  buildTreeUpdatesAtomXml,
  buildUserHarvestCalendarIcs,
  confirmTreeShipmentDeliveryForUser,
  getPublicTreeProfile,
  listPublicTreeOfferings,
  readTreeAdoptionProfileInput,
  updateAdoptionProfileForUser,
} from '../../Support/trees/catalog'

import { addTreeNote, removeTreeNote } from '../../Support/trees/notes'

const PUBLIC_JSON = { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' }
const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function safeSlug(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
}

function requestOrigin(request: { headers?: Headers, url?: string }): string {
  const raw = request.headers?.get?.('origin') || request.url || ''
  try {
    if (/^https?:\/\//i.test(raw))
      return new URL(raw).origin
  }
  catch {
    // Fall back to APP_URL below.
  }
  return normalizedAppUrl(process.env.APP_URL)
}

export const TreeCatalogIndexAction = new Action({
  name: 'TreeCatalogIndexAction',
  description: 'List active adoptable orchard trees across participating farms',
  method: 'GET',

  async handle(request: RequestInstance) {
    const species = String(request.get('species') ?? '').trim().toLowerCase()
    const query = String(request.get('q') ?? '').trim()
    const trees = await listPublicTreeOfferings({
      ...(species ? { species } : {}),
      ...(query ? { query } : {}),
    })
    const billing = treeBillingStatus()
    return Response.json({
      ok: true,
      billingMode: billing.mode,
      count: trees.length,
      trees,
    }, { headers: PUBLIC_JSON })
  },
})

export const TreeProfileShowAction = new Action({
  name: 'TreeProfileShowAction',
  description: 'Show a single adoptable orchard tree profile and its seasonal updates',
  method: 'GET',

  async handle(request: RequestInstance) {
    const slug = safeSlug(request.getParam('slug'))
    const profile = slug ? await getPublicTreeProfile(slug) : null
    if (!profile)
      return Response.json({ ok: false, message: 'Tree profile not found.' }, { status: 404, headers: PRIVATE_JSON })
    return Response.json({
      ok: true,
      tree: profile.offering,
      updates: profile.updates,
    }, { headers: PUBLIC_JSON })
  },
})

export const TreeAdoptAction = new Action({
  name: 'TreeAdoptAction',
  description: 'Subscribe to rent an orchard tree through Stacks payments billing',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('tree-adopt', 20).per('minute')

    const slug = safeSlug(request.getParam('slug'))
    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!user?.id) {
      return wantsHtml(request)
        ? seeOther(`/login?next=${encodeURIComponent(slug ? `/trees/${slug}` : '/trees')}`, request)
        : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    }

    if (!slug)
      return wantsHtml(request) ? seeOther('/trees?e=not_found', request) : Response.json({ ok: false, message: 'Tree slug required.' }, { status: 404, headers: PRIVATE_JSON })

    const profile = readTreeAdoptionProfileInput(key => request.get(key))
    const rawQty = Number(String(request.get('quantity') ?? '1').trim())
    const quantity = Number.isSafeInteger(rawQty) && rawQty >= 1 ? rawQty : 1

    const outcome = await startTreeAdoptionSubscription({
      slug,
      user: { id: Number(user.id), name: user.name, email: user.email },
      profile,
      quantity,
      continueId: holdingId(request.get('continue_id')) || undefined,
      origin: requestOrigin(request as unknown as { headers?: Headers, url?: string }),
      localePrefix: localePrefixFromRequest(request),
    })

    if (!outcome.ok) {
      const status = { not_found: 404, checkout_failed: 502, billing_unavailable: 503, sold_out: 409, already_adopted: 409 }[outcome.code]
      return wantsHtml(request)
        ? seeOther(`/trees/${slug}?e=${outcome.code}`, request)
        : Response.json({ ok: false, code: outcome.code, message: outcome.message }, { status, headers: PRIVATE_JSON })
    }

    if (outcome.mode === 'stripe') {
      if (wantsHtml(request)) {
        return new Response(null, {
          status: 303,
          headers: {
            'Location': outcome.checkoutUrl,
            'Cache-Control': 'private, no-store',
          },
        })
      }
      return Response.json({
        ok: true,
        mode: 'stripe',
        adoptionId: outcome.adoptionId,
        checkoutUrl: outcome.checkoutUrl,
        sessionId: outcome.sessionId,
      }, { status: 201, headers: PRIVATE_JSON })
    }

    return wantsHtml(request)
      ? seeOther(`/trees/${slug}?ok=adopted`, request)
      : Response.json({
          ok: true,
          mode: 'local',
          adoptionId: outcome.adoptionId,
          subscriptionId: outcome.subscriptionId,
          shipmentsScheduled: outcome.shipmentsScheduled,
        }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const TreeAdoptionCancelAction = new Action({
  name: 'TreeAdoptionCancelAction',
  description: 'Cancel an adopted tree subscription at the end of the current billing period',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('tree-adoption-manage', 30).per('minute')

    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!user?.id)
      return wantsHtml(request) ? seeOther('/login?next=/my-trees', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const adoptionId = holdingId(request.getParam('id'))
    const returnSlug = safeSlug(request.get('return_slug'))
    const back = returnSlug ? `/trees/${returnSlug}` : '/my-trees'
    if (!adoptionId)
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Adoption not found.' }, { status: 404, headers: PRIVATE_JSON })

    const outcome = await cancelTreeAdoptionForUser(Number(user.id), adoptionId)
    if (outcome === 'unavailable')
      return wantsHtml(request) ? seeOther(`${back}?e=checkout_failed`, request) : Response.json({ ok: false, message: 'Could not confirm cancellation.' }, { status: 503, headers: PRIVATE_JSON })
    if (outcome === 'not_found')
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Adoption not found.' }, { status: 404, headers: PRIVATE_JSON })

    return wantsHtml(request)
      ? seeOther(`${back}?ok=${outcome === 'canceled' ? 'released' : 'canceled'}`, request)
      : Response.json({ ok: true, status: outcome }, { headers: PRIVATE_JSON })
  },
})

export const TreeAdoptionResumeAction = new Action({
  name: 'TreeAdoptionResumeAction',
  description: 'Resume a canceling tree adoption subscription before the billing period ends',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('tree-adoption-manage', 30).per('minute')

    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!user?.id)
      return wantsHtml(request) ? seeOther('/login?next=/my-trees', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const adoptionId = holdingId(request.getParam('id'))
    const returnSlug = safeSlug(request.get('return_slug'))
    const back = returnSlug ? `/trees/${returnSlug}` : '/my-trees'
    if (!adoptionId)
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Adoption not found.' }, { status: 404, headers: PRIVATE_JSON })

    const resumed = await resumeTreeAdoptionForUser(Number(user.id), adoptionId)
    if (!resumed)
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Adoption cannot be resumed.' }, { status: 404, headers: PRIVATE_JSON })

    return wantsHtml(request)
      ? seeOther(`${back}?ok=resumed`, request)
      : Response.json({ ok: true, status: 'active' }, { headers: PRIVATE_JSON })
  },
})

export const TreeAdoptionProfileAction = new Action({
  name: 'TreeAdoptionProfileAction',
  description: 'Update tree nickname, dedication, or harvest delivery address for an adoption',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('tree-adoption-manage', 40).per('minute')

    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!user?.id)
      return wantsHtml(request) ? seeOther('/login?next=/my-trees', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const adoptionId = holdingId(request.getParam('id'))
    const returnSlug = safeSlug(request.get('return_slug'))
    const back = returnSlug ? `/trees/${returnSlug}` : '/my-trees'
    if (!adoptionId)
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Adoption not found.' }, { status: 404, headers: PRIVATE_JSON })

    const input = readTreeAdoptionProfileInput(key => request.get(key))
    const saved = await updateAdoptionProfileForUser(Number(user.id), adoptionId, input)
    if (!saved)
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Adoption not found.' }, { status: 404, headers: PRIVATE_JSON })

    return wantsHtml(request)
      ? seeOther(`${back}?ok=profile_saved`, request)
      : Response.json({ ok: true }, { headers: PRIVATE_JSON })
  },
})

export const TreeBillingPortalAction = new Action({
  name: 'TreeBillingPortalAction',
  description: 'Create a single-use Stripe Customer Billing Portal session for tree subscriptions',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('tree-billing-portal', 20).per('minute')

    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!user?.id)
      return wantsHtml(request) ? seeOther('/login?next=/my-trees', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const origin = requestOrigin(request as unknown as { headers?: Headers, url?: string })
    const prefix = localePrefixFromRequest(request)
    const portal = await createBillingPortalForUser(Number(user.id), `${origin}${prefix}/my-trees`)
    if (!portal.ok) {
      return wantsHtml(request)
        ? seeOther('/my-trees?e=portal_unavailable', request)
        : Response.json({ ok: false, message: portal.message }, { status: 503, headers: PRIVATE_JSON })
    }

    if (wantsHtml(request)) {
      return new Response(null, {
        status: 303,
        headers: {
          'Location': portal.url,
          'Cache-Control': 'private, no-store',
        },
      })
    }
    return Response.json({ ok: true, url: portal.url }, { headers: PRIVATE_JSON })
  },
})

export const TreeHarvestCalendarAction = new Action({
  name: 'TreeHarvestCalendarAction',
  description: 'Export upcoming orchard harvest shipment boxes for the signed-in adopter as an iCalendar (.ics) feed',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('tree-harvest-calendar', 30).per('minute')
    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!user?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const ics = await buildUserHarvestCalendarIcs(Number(user.id), user.name)
    return new Response(ics, {
      status: 200,
      headers: {
        ...PRIVATE_JSON,
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'attachment; filename="open-farming-harvest-calendar.ics"',
      },
    })
  },
})

export const TreeUpdatesAtomAction = new Action({
  name: 'TreeUpdatesAtomAction',
  description: 'Serve an RFC 4287 Atom 1.0 XML feed of seasonal orchard updates for an adoptable tree',
  method: 'GET',

  async handle(request: RequestInstance) {
    const slug = safeSlug(request.getParam('slug'))
    const origin = requestOrigin(request as unknown as { headers?: Headers, url?: string })
    const xml = slug ? await buildTreeUpdatesAtomXml(slug, origin) : null
    if (!xml)
      return Response.json({ ok: false, message: 'Tree profile not found.' }, { status: 404, headers: PRIVATE_JSON })
    return new Response(xml, {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
        'Content-Type': 'application/atom+xml; charset=utf-8',
      },
    })
  },
})

export const TreeShipmentConfirmDeliveryAction = new Action({
  name: 'TreeShipmentConfirmDeliveryAction',
  description: 'Confirm receipt of a shipped harvest box as the authenticated adopter',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('tree-adoption-manage', 30).per('minute')

    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!user?.id)
      return wantsHtml(request) ? seeOther('/login?next=/my-trees', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const shipmentId = holdingId(request.getParam('id'))
    const returnSlug = safeSlug(request.get('return_slug'))
    const back = returnSlug ? `/trees/${returnSlug}` : '/my-trees'
    if (!shipmentId)
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Shipment not found.' }, { status: 404, headers: PRIVATE_JSON })

    const outcome = await confirmTreeShipmentDeliveryForUser(Number(user.id), shipmentId)
    if (!outcome.confirmed)
      return wantsHtml(request) ? seeOther(`${back}?e=not_found`, request) : Response.json({ ok: false, message: 'Shipped box not found for this account.' }, { status: 404, headers: PRIVATE_JSON })

    if (outcome.farmId) {
      try {
        publishHoldingEvent(outcome.farmId, 'tree.shipment_delivered', {
          shipmentId,
          offeringId: outcome.offeringId ?? null,
        })
      }
      catch {
        // SSE hub is best-effort in isolated tests.
      }
    }

    return wantsHtml(request)
      ? seeOther(`${back}?ok=delivered`, request)
      : Response.json({ ok: true, id: shipmentId, status: 'delivered' }, { headers: PRIVATE_JSON })
  },
})

/** Account-owned contributions on a public listing. No holding or author ID is accepted from the form. */
export const TreeNoteAction = new Action({
  name: 'TreeNoteAction',
  description: 'Save a private tree note, post a public comment or remove your own entry',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('tree-note', 12).per('minute')
    const slug = safeSlug(request.getParam('slug'))
    const user = await userFromNativeRequest(request as unknown as { headers: Headers })
    const html = wantsHtml(request)
    const back = (code: string) => seeOther(`/trees/${slug}?entry=${code}#tree-notes`, request)
    const json = (status: number) => Response.json({ ok: status < 400 }, { status, headers: PRIVATE_JSON })

    if (!user)
      return html ? seeOther(`/login?next=/trees/${slug}`, request) : json(401)
    if (user.impersonation || !user.emailVerified)
      return html ? back('denied') : json(403)
    const profile = await getPublicTreeProfile(slug)
    if (!profile)
      return html ? seeOther('/trees?e=not_found', request) : json(404)

    const offeringId = profile.offering.id
    if (request.get('operation') === 'delete') {
      const id = holdingId(request.get('entry_id'))
      if (!id || !await removeTreeNote(offeringId, user.id, id))
        return html ? back('missing') : json(404)
      return html ? back('removed') : json(200)
    }
    const saved = await addTreeNote(offeringId, user.id, request.get('visibility'), request.get('body'))
    if (!saved)
      return html ? back('invalid') : json(422)
    return html ? back('saved') : json(201)
  },
})
