import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import { accountPreferences, requestLocale } from '../../Support/account-preferences'
import { normalizedAppUrl, seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { createCalendarLink, endCalendarLinks, holdingCalendarIcs, resolveCalendarLink } from '../../Support/holding-calendar'
import { auditHoldingAction, holdingForAction, refuseHolding } from '../../Support/holding-request'
import { stashSecretForReveal } from '../../Support/integrations/secret-reveal'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_ICS = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function icsResponse(ics: string, farmId: number, headers: Record<string, string> = {}): Response {
  return new Response(ics, {
    status: 200,
    headers: {
      ...PRIVATE_ICS,
      ...headers,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="openfarming-holding-${farmId}.ics"`,
    },
  })
}

/**
 * `GET /api/calendar/holding.ics`
 * Downloads the holding's calendar as RFC 5545 iCalendar: booked flights, herd
 * moves, the end of spray and veterinary waiting periods and the SORA permit.
 */
export default new Action({
  name: 'CalendarFeedAction',
  description: 'Download RFC 5545 iCalendar feed of holding flights, herd moves, waiting periods and permit expiries',
  method: 'GET',

  async handle(request: RequestInstance) {
    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'calendar:read')
    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_ICS, ...apiKey.quotaHeaders } })
      const farm = { id: apiKey.farmId, name: `Holding #${apiKey.farmId}` }
      return icsResponse(await holdingCalendarIcs(farm, requestLocale(request)), farm.id, apiKey.quotaHeaders)
    }
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_ICS })
    const access = await holdingForAction(request, farmer, 'calendar:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_ICS })
    return icsResponse(await holdingCalendarIcs(access.farm, requestLocale(request)), access.farm.id)
  },
})

/**
 * `GET /api/calendar/feed/{token}`
 * The same calendar for a phone or desktop calendar that subscribes with a
 * private link, because it cannot sign in.
 */
export const CalendarSubscriptionAction = new Action({
  name: 'CalendarSubscriptionAction',
  description: 'Read a holding calendar through a private subscription link',
  method: 'GET',

  async handle(request: RequestInstance) {
    const headers = { 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }
    const link = await resolveCalendarLink(String(request.getParam('token') ?? '').trim())
    if (!link)
      return Response.json({ ok: false, message: 'This calendar link has ended. Make a new one on the flights page.' }, { status: 403, headers: { ...PRIVATE_ICS, ...headers } })
    return icsResponse(await holdingCalendarIcs(link.farm, link.locale, { linkExpiresAt: link.expiresAt }), link.farm.id, headers)
  },
})

/** The holding whose calendar link this person may make or end, or the answer that refuses. */
async function linkHolding(request: RequestInstance) {
  if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
    return { refusal: sameOriginRejection() }
  await rateLimit('calendar-links', 30).per('hour')
  const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
  if (!farmer?.id)
    return { refusal: wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_ICS }) }
  const access = await holdingForAction(request, farmer, 'calendar:read')
  if (!access.ok)
    return { refusal: refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_ICS) }
  return { farmer, farm: access.farm }
}

/** `POST /api/calendar/links`: makes this person's subscription link, replacing the one they had. */
export const CalendarLinkCreateAction = new Action({
  name: 'CalendarLinkCreateAction',
  description: 'Create the private calendar subscription link of the signed-in person',
  method: 'POST',

  async handle(request: RequestInstance) {
    const { refusal, farmer, farm } = await linkHolding(request)
    if (refusal)
      return refusal
    // A page says which language it is in; an app has only what the account chose.
    const locale = wantsHtml(request) ? requestLocale(request) : (await accountPreferences(Number(farmer.id))).locale
    const { token, expiresAt } = createCalendarLink(farm.id, Number(farmer.id), locale)
    const url = `${normalizedAppUrl(env.APP_URL)}/api/calendar/feed/${token}`
    auditHoldingAction(request, farmer, farm.id, { action: 'calendar.link_create', target: `user:${farmer.id}`, outcome: 'allow', metadata: { expiresAt } })
    if (wantsHtml(request)) {
      const reveal = stashSecretForReveal(farm.id, Number(farmer.id), 'calendar_link', url)
      return seeOther(`${withFarmQuery(`/dashboard/flights?reveal=${reveal}`, farm.id)}#calendar`, request)
    }
    return Response.json({ ok: true, data: { url, expiresAt } }, { status: 201, headers: PRIVATE_ICS })
  },
})

/** `POST /api/calendar/links/revoke`: ends this person's subscription link. */
export const CalendarLinkRevokeAction = new Action({
  name: 'CalendarLinkRevokeAction',
  description: 'End the private calendar subscription link of the signed-in person',
  method: 'POST',

  async handle(request: RequestInstance) {
    const { refusal, farmer, farm } = await linkHolding(request)
    if (refusal)
      return refusal
    const ended = endCalendarLinks(farm.id, Number(farmer.id))
    if (ended)
      auditHoldingAction(request, farmer, farm.id, { action: 'calendar.link_revoke', target: `user:${farmer.id}`, outcome: 'allow' })
    if (wantsHtml(request))
      return seeOther(`${withFarmQuery('/dashboard/flights?ok=calendar_ended', farm.id)}#calendar`, request)
    return Response.json({ ok: ended }, { status: ended ? 200 : 404, headers: PRIVATE_ICS })
  },
})
