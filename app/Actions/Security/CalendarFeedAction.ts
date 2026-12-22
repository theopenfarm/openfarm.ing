import { Action } from '@stacksjs/actions'
import { farmFor, flightsFor, requestedFarmIdFromUrl } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { buildHoldingCalendarIcs } from '../../Support/interoperability'
import { securityOverviewFor } from '../../Support/security/incidents'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'
import { waitingPeriodEvents } from '../../Support/waiting-periods'

const PRIVATE_ICS = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/calendar/holding.ics`
 * Exports scheduled scouting flights, the end of spray and veterinary waiting
 * periods and SORA permit expiry reminders as RFC 5545 iCalendar.
 */
export default new Action({
  name: 'CalendarFeedAction',
  description: 'Download RFC 5545 iCalendar feed of holding flights and permit expiries',
  method: 'GET',

  async handle(request: RequestInstance) {
    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'calendar:read')
    let farm: { id: number, name: string } | null = null
    let extraHeaders: Record<string, string> = {}
    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_ICS, ...apiKey.quotaHeaders } })
      farm = { id: apiKey.farmId, name: `Holding #${apiKey.farmId}` }
      extraHeaders = apiKey.quotaHeaders
    }
    else {
      const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
      if (!farmer?.id)
        return new Response(null, { status: 401, headers: PRIVATE_ICS })
      const reqFarmId = holdingId(request.get('farm_id') ?? request.get('farm')) ?? requestedFarmIdFromUrl((request as unknown as { url?: string }).url)
      farm = await farmFor(Number(farmer.id), reqFarmId)
    }
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding found.' }, { status: 403, headers: PRIVATE_ICS })

    const [flights, sec] = await Promise.all([
      flightsFor(farm.id, undefined, null, { status: 'scheduled' }),
      securityOverviewFor(farm.id),
    ])

    const events = flights
      .filter(f => f.status === 'scheduled')
      .map(f => ({
        uid: `flight-${f.id}`,
        summary: `Open Farming flight: ${f.field} (${f.purpose})`,
        description: `${f.hectares} ha scheduled scouting/treatment pass.`,
        startsAt: f.flownOn ? `${f.flownOn}T07:00:00Z` : new Date().toISOString(),
      }))

    if (sec.permit.soraExpiresAt) {
      events.push({
        uid: `sora-${farm.id}`,
        summary: `Renew EASA SORA night permit (${sec.permit.soraPermitRef || 'holding'})`,
        description: 'Specific-category night aviation authorisation expiry deadline.',
        startsAt: sec.permit.soraExpiresAt,
      })
    }

    const ics = buildHoldingCalendarIcs(farm.name, [...events, ...waitingPeriodEvents(farm.id)])
    return new Response(ics, {
      status: 200,
      headers: {
        ...PRIVATE_ICS,
        ...extraHeaders,
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="openfarming-holding-${farm.id}.ics"`,
      },
    })
  },
})
