import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { normalizedAppUrl, seeOther, wantsHtml } from '../../Support/formResponse'
import { buildKitzrettungGpx, buildKitzrettungKml } from '../../Support/interoperability'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { confirmFawnRescued, createKitzrettungLink, verifyKitzrettungToken } from '../../Support/wildlife/kitzrettung'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/wildlife/rescue-links`
 * Creates an expiring HMAC-signed volunteer rescue pin URL for pre-mowing Kitzrettung.
 */
export const KitzrettungCreateLinkAction = new Action({
  name: 'KitzrettungCreateLinkAction',
  description: 'Generate an expiring signed volunteer link for thermal fawn rescue pins',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('kitzrettung-create', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    const fieldId = holdingId(request.get('field_id'))
    if (!fieldId || ownedIds.length === 0)
      return Response.json({ ok: false, message: 'Valid owned field_id is required.' }, { status: 422, headers: PRIVATE_JSON })

    const field = await Field.where('id', fieldId).whereIn('farm_id', ownedIds).first() as any
    if (!field?.id)
      return Response.json({ ok: false, message: 'Field not found on this holding.' }, { status: 404, headers: PRIVATE_JSON })

    const rawPins = request.get('pins')
    if (Array.isArray(rawPins) && rawPins.length > 50)
      return Response.json({ ok: false, message: 'At most 50 fawn pins are allowed per rescue link.' }, { status: 422, headers: PRIVATE_JSON })
    const pins = Array.isArray(rawPins) && rawPins.length > 0
      ? rawPins.map((p: any, idx: number) => {
          const lat = Number(p?.lat ?? 52.62)
          const lon = Number(p?.lon ?? 10.08)
          const confidence = Number(p?.confidence ?? 0.92)
          const thermalDeltaC = Number(p?.thermalDeltaC ?? 11.5)
          if (
            !Number.isFinite(lat) || lat < -90 || lat > 90
            || !Number.isFinite(lon) || lon < -180 || lon > 180
          ) {
            return null
          }
          return {
            id: String(p?.id || `fawn-${idx + 1}`).replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 32) || `fawn-${idx + 1}`,
            label: String(p?.label || `Thermal fawn #${idx + 1}`).slice(0, 80),
            lat,
            lon,
            confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.92,
            thermalDeltaC: Number.isFinite(thermalDeltaC) ? Math.max(0, Math.min(60, thermalDeltaC)) : 11.5,
          }
        }).filter((p): p is NonNullable<typeof p> => p !== null)
      : [{ id: 'fawn-1', label: 'Thermal fawn #1 (meadow edge)', lat: 52.6214, lon: 10.0812, confidence: 0.94, thermalDeltaC: 12.1 }]
    if (pins.length === 0)
      return Response.json({ ok: false, message: 'At least one pin with valid WGS84 coordinates is required.' }, { status: 422, headers: PRIVATE_JSON })

    const rawMow = String(request.get('mow_starts_at') ?? new Date(Date.now() + 2 * 3_600_000).toISOString()).trim()
    if (!Number.isFinite(Date.parse(rawMow)))
      return Response.json({ ok: false, message: 'Provide a valid ISO-8601 mow_starts_at timestamp.' }, { status: 422, headers: PRIVATE_JSON })

    const rawTtl = Number(request.get('ttl_seconds') ?? 8 * 3600)
    const ttlSeconds = Number.isFinite(rawTtl) ? Math.max(300, Math.min(48 * 3600, Math.floor(rawTtl))) : 8 * 3600

    const baseUrl = normalizedAppUrl(env.APP_URL)
    const created = createKitzrettungLink({
      baseUrl,
      farmId: Number(field.farm_id),
      fieldId: Number(field.id),
      fieldName: String(field.name ?? `Field ${field.id}`),
      mowStartsAt: rawMow,
      pins,
      ttlSeconds,
    })

    if (wantsHtml(request))
      return seeOther(`/rescue/${encodeURIComponent(created.token)}`, request)

    return Response.json({ ok: true, data: created }, { status: 201, headers: PRIVATE_JSON })
  },
})

/**
 * `GET /api/wildlife/rescue/{token}`
 * Read-only guest endpoint for volunteers holding a valid expiring rescue token.
 */
const CAPABILITY_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Pragma': 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

export const KitzrettungShowAction = new Action({
  name: 'KitzrettungShowAction',
  description: 'Read thermal fawn rescue coordinates for a valid expiring volunteer token',
  method: 'GET',

  async handle(request: RequestInstance) {
    const token = String(request.getParam('token') ?? '').trim()
    const check = verifyKitzrettungToken(token)
    if (!check.valid || !check.session)
      return Response.json({ ok: false, message: check.reason ?? 'Invalid or expired rescue link.' }, { status: 403, headers: CAPABILITY_HEADERS })

    const format = String(request.get('format') ?? 'json').toLowerCase()
    if (format === 'gpx') {
      return new Response(buildKitzrettungGpx(check.session.fieldName, check.session.pins), {
        status: 200,
        headers: {
          ...CAPABILITY_HEADERS,
          'Content-Type': 'application/gpx+xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="kitzrettung-field-${check.session.fieldId}.gpx"`,
        },
      })
    }
    if (format === 'kml') {
      return new Response(buildKitzrettungKml(check.session.fieldName, check.session.pins), {
        status: 200,
        headers: {
          ...CAPABILITY_HEADERS,
          'Content-Type': 'application/vnd.google-earth.kml+xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="kitzrettung-field-${check.session.fieldId}.kml"`,
        },
      })
    }

    return Response.json({ ok: true, data: check.session }, { headers: CAPABILITY_HEADERS })
  },
})

/**
 * `POST /api/wildlife/rescue/{token}/confirm`
 * Allows a ground volunteer to mark one fawn pin as safely rescued/cleared.
 */
export const KitzrettungConfirmAction = new Action({
  name: 'KitzrettungConfirmAction',
  description: 'Confirm a thermal fawn pin has been safely rescued before mowing',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('kitzrettung-confirm', 60).per('minute')

    const token = String(request.getParam('token') ?? '').trim()
    const pinId = String(request.get('pin_id') ?? '').trim()
    const volunteer = String(request.get('volunteer') ?? 'Field volunteer').trim()

    const result = confirmFawnRescued(token, pinId, volunteer)
    if (wantsHtml(request)) {
      const redirect = seeOther(`/rescue/${encodeURIComponent(token)}${result.ok ? '?ok=rescued' : '?e=invalid'}`, request)
      for (const [k, v] of Object.entries(CAPABILITY_HEADERS))
        redirect.headers.set(k, v)
      return redirect
    }

    if (!result.ok)
      return Response.json({ ok: false, message: result.reason }, { status: 400, headers: CAPABILITY_HEADERS })

    return Response.json({ ok: true, data: result.session }, { headers: CAPABILITY_HEADERS })
  },
})

export default KitzrettungCreateLinkAction
