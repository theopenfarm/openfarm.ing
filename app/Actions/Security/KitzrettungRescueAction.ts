import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import Detection from '../../Models/Detection'
import { holdingId } from '../../Support/farmer-ownership'
import { normalizedAppUrl, seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { auditHoldingAction, holdingsForAction, reachCovers, refuseHolding } from '../../Support/holding-request'
import { buildKitzrettungGpx, buildKitzrettungKml } from '../../Support/interoperability'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { RESOLVED_DETECTION_STATES } from '../../Support/dashboard'
import { defineAssessment, maybe, need } from '../../Support/assessment'
import { BIRD_SPECIES_GROUPS, DETERRENT_METHODS, evaluateBirdDeterrenceCompliance } from '../../Support/wildlife/bird-deterrence-compliance'
import type { FawnPinInput } from '../../Support/wildlife/kitzrettung'
import { confirmFawnReleased, confirmFawnRescued, createKitzrettungLink, evaluateKitzrettungCompliance, listKitzrettungLinks, RESCUE_LINK_MAX_PINS, revokeKitzrettungLink, verifyKitzrettungToken } from '../../Support/wildlife/kitzrettung'
import { evaluateWildlifeMowingCorridor } from '../../Support/wildlife/wildlife-corridor-and-mowing'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
/** How recent a wildlife find must be to go on a rescue link: fawns do not stay put for long. */
const FIND_WINDOW_MS = 48 * 3_600_000

function finiteOrUndefined(value: unknown): number | undefined {
  const n = Number(value)
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? undefined : n
}

/**
 * `POST /api/wildlife/rescue-links`
 * Shares a field's recent wildlife finds with the people who walk it before mowing.
 */
export const KitzrettungCreateLinkAction = new Action({
  name: 'KitzrettungCreateLinkAction',
  description: 'Share a field\'s recent wildlife finds as an expiring rescue link',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('kitzrettung-create', 30).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const fieldId = holdingId(request.get('field_id'))
    const access = await holdingsForAction(request, farmer, { any: ['fields:write', 'detections:write'] })
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const field = fieldId ? await Field.where('id', fieldId).whereIn('farm_id', access.reach.map(holding => holding.id)).first() as { id: number, farm_id: number, name?: string } | undefined : undefined
    if (!field?.id || !reachCovers(access.reach, Number(field.farm_id), Number(field.id)))
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=rescue', request) : Response.json({ ok: false, message: 'Field not found on a holding you may share finds for.' }, { status: 404, headers: PRIVATE_JSON })
    const farmId = Number(field.farm_id)
    const back = (code: string) => seeOther(`/dashboard/fields?farm=${farmId}&e=${code}`, request)

    // Finds sent with the request, or the field's own recent wildlife detections.
    const rawPins = request.get('pins')
    let pins: FawnPinInput[]
    if (Array.isArray(rawPins) && rawPins.length > 0) {
      pins = rawPins.map((p: Record<string, unknown>) => ({
        id: p?.id === undefined ? undefined : String(p.id),
        label: p?.label === undefined ? undefined : String(p.label),
        lat: Number(p?.lat ?? Number.NaN),
        lon: Number(p?.lon ?? Number.NaN),
        confidence: finiteOrUndefined(p?.confidence),
        thermalDeltaC: finiteOrUndefined(p?.thermalDeltaC) ?? null,
      }))
    }
    else {
      const since = new Date(Date.now() - FIND_WINDOW_MS).toISOString().replace('T', ' ').slice(0, 19)
      const finds = await Detection.where('field_id', field.id)
        .where('kind', 'wildlife')
        // A find somebody confirmed is one to walk to, just like one nobody has looked at yet.
        .whereNotIn('status', RESOLVED_DETECTION_STATES)
        .where('created_at', '>=', since)
        .orderBy('created_at', 'desc')
        .limit(RESCUE_LINK_MAX_PINS)
        .get() as Array<{ id: number, label?: string, latitude?: number | null, longitude?: number | null, confidence?: number | null }>
      pins = finds
        .filter(d => Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude)) && (Number(d.latitude) !== 0 || Number(d.longitude) !== 0))
        .map(d => ({ id: `d${d.id}`, label: String(d.label ?? ''), lat: Number(d.latitude), lon: Number(d.longitude), confidence: Number(d.confidence ?? 0), thermalDeltaC: null }))
    }
    if (pins.length === 0)
      return wantsHtml(request) ? back('rescue_nofinds') : Response.json({ ok: false, message: 'No wildlife finds with a position on this field in the last 48 hours.' }, { status: 422, headers: PRIVATE_JSON })

    const rawMow = String(request.get('mow_starts_at') ?? '').trim()
    const ttlRaw = finiteOrUndefined(request.get('ttl_seconds'))
    let created: ReturnType<typeof createKitzrettungLink>
    try {
      created = createKitzrettungLink(normalizedAppUrl(env.APP_URL), {
        farmId,
        fieldId: Number(field.id),
        fieldName: String(field.name ?? ''),
        mowStartsAt: rawMow || null,
        pins,
        ttlSeconds: ttlRaw,
      })
    }
    catch (error) {
      return wantsHtml(request) ? back('rescue') : Response.json({ ok: false, message: error instanceof Error ? error.message : 'Could not create the rescue link.' }, { status: 422, headers: PRIVATE_JSON })
    }

    auditHoldingAction(request, farmer, farmId, {
      action: 'wildlife.rescue_link.create',
      target: `field:${field.id}:${created.session.id}`,
      outcome: 'allow',
      metadata: { finds: pins.length, expiresAt: created.session.expiresAt },
    })

    // The farmer lands on the rescue page, whose address is the link to share.
    if (wantsHtml(request))
      return seeOther(`/rescue/${created.token}`, request)

    return Response.json({ ok: true, data: { url: created.url, token: created.token, id: created.session.id, expiresAt: created.session.expiresAt } }, { status: 201, headers: PRIVATE_JSON })
  },
})

/**
 * `POST /api/wildlife/rescue-links/{sessionId}/revoke`
 * Ends a rescue link before it expires. Whoever may share finds of a field may
 * end that field's links; any other link answers as if it did not exist.
 */
export const KitzrettungRevokeLinkAction = new Action({
  name: 'KitzrettungRevokeLinkAction',
  description: 'End a fawn rescue link before it expires',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('kitzrettung-revoke', 60).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, { any: ['fields:write', 'detections:write'] })
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)

    const sessionId = String(request.getParam('sessionId') ?? '').trim()
    const link = access.reach
      .flatMap(holding => listKitzrettungLinks(holding.id))
      .find(item => item.sessionId === sessionId && reachCovers(access.reach, item.farmId, item.fieldId))
    const revoked = link !== undefined && revokeKitzrettungLink(link.farmId, sessionId)
    if (revoked) {
      auditHoldingAction(request, farmer, link.farmId, {
        action: 'wildlife.rescue_link.revoke',
        target: sessionId,
        outcome: 'allow',
      })
    }
    if (wantsHtml(request))
      return seeOther(withFarmQuery(`/dashboard/fields?${revoked ? 'ok' : 'e'}=rescue_revoked`, revoked ? link.farmId : access.requestedFarmId), request)
    return Response.json({ ok: revoked }, { status: revoked ? 200 : 404, headers: PRIVATE_JSON })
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
    if (!check.valid)
      return Response.json({ ok: false, message: check.reason === 'expired' ? 'This rescue link has expired or was ended.' : 'Invalid rescue link.' }, { status: 403, headers: CAPABILITY_HEADERS })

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
    const volunteer = String(request.get('volunteer') ?? '').trim()
    const actionKind = String(request.get('action') ?? 'rescue').trim().toLowerCase()

    const result = actionKind === 'release'
      ? confirmFawnReleased(token, pinId, volunteer)
      : confirmFawnRescued(token, pinId, volunteer)
    if (wantsHtml(request)) {
      const outcome = result.ok
        ? (actionKind === 'release' ? '?ok=released' : '?ok=rescued')
        : result.reason === 'already_rescued'
          ? '?e=already'
          : result.reason === 'already_released'
            ? '?e=already_released'
            : '?e=invalid'
      const redirect = seeOther(`/rescue/${encodeURIComponent(token)}${outcome}`, request)
      for (const [k, v] of Object.entries(CAPABILITY_HEADERS))
        redirect.headers.set(k, v)
      return redirect
    }

    if (!result.ok) {
      const conflict = result.reason === 'already_rescued' || result.reason === 'already_released' || result.reason === 'not_rescued'
      return Response.json({ ok: false, message: result.reason }, { status: conflict ? 409 : 400, headers: CAPABILITY_HEADERS })
    }

    return Response.json({ ok: true, data: result.session }, { headers: CAPABILITY_HEADERS })
  },
})

export const KitzrettungAuditAction = defineAssessment({
  name: 'KitzrettungAuditAction',
  description: 'Evaluate TierSchG §1/§17 & BJagdG pre-mowing fawn rescue due diligence, 4-hour staleness limit, and post-mowing release proof',
  path: '/api/wildlife/kitzrettung-audit',
  limit: 'wildlife-kitzrettung-audit',
  fields: {
    fieldName: need.string({ maxLength: 120 }),
    searchCompletedAtIso: need.timestamp(),
    mowStartsAtIso: need.timestamp(),
    hoursAfterLocalSunrise: need.number({ min: -4, max: 18 }),
    ambientTempC: need.number({ min: -20, max: 50 }),
    parcelCoveragePct: need.number({ min: 0, max: 100 }),
    hotspotsDetected: need.integer({ min: 0, max: 500 }),
    hotspotsPhysicallyCleared: need.integer({ min: 0, max: 500 }),
    huntingTenantNotified: need.boolean(),
    mowingPatternInsideOut: need.boolean(),
    scentFreeHandlingConfirmed: need.boolean(),
    boxedFawnsCount: maybe.integer({ min: 0, max: 500 }),
    releasedFawnsCount: maybe.integer({ min: 0, max: 500 }),
    maxBasketDurationHours: maybe.number({ min: 0, max: 48 }),
  },
  evaluate: evaluateKitzrettungCompliance,
})

export const BirdDeterrenceCheckAction = defineAssessment({
  name: 'BirdDeterrenceCheckAction',
  description: 'Evaluate BNatSchG §§ 39/44/45(7), EU Birds Directive 2009/147/EC, and Nachtruhe compliance for non-lethal bird deterrence',
  path: '/api/wildlife/bird-deterrence-check',
  limit: 'wildlife-bird-deterrence-check',
  fields: {
    speciesGroup: need.oneOf(BIRD_SPECIES_GROUPS),
    method: need.oneOf(DETERRENT_METHODS),
    monthNumber: need.integer({ min: 1, max: 12 }),
    localHour24: need.number({ min: 0, max: 23.99 }),
    insideSpaOrWetland: need.boolean(),
    activeNestingSitePresent: need.boolean(),
    section45DerogationRef: maybe.string({ maxLength: 120 }),
    distanceToDwellingM: need.number({ min: 0, max: 100_000 }),
    standoffDistanceM: need.number({ min: 0, max: 10_000 }),
  },
  evaluate: evaluateBirdDeterrenceCompliance,
})

export const WildlifeMowingCorridorAction = defineAssessment({
  name: 'WildlifeMowingCorridorAction',
  description: 'Evaluate BNatSchG §§ 39/44, BJagdG & TierSchG §§ 1/17 wildlife-safe mowing pattern, cutting height, night-mowing ban, refuge strips, and ASF/boar harvest notice',
  path: '/api/wildlife/mowing-corridor-check',
  limit: 'wildlife-mowing-corridor',
  fields: {
    parcelName: need.string({ maxLength: 120 }),
    mowingPattern: need.oneOf(['inside_out_or_strip', 'outside_in_spiral'] as const),
    cuttingHeightCm: need.number({ min: 0, max: 50 }),
    conditionerOrMulcherActive: need.boolean(),
    isHighBiodiversityOrWetMeadow: need.boolean(),
    isNightMowing: need.boolean(),
    unmownRefugeStripPct: need.number({ min: 0, max: 100 }),
    inWildBoarOrAsfHuntingZone: need.boolean(),
    huntingTenantNotifiedBeforeHarvest: maybe.boolean(),
  },
  evaluate: evaluateWildlifeMowingCorridor,
})

export default KitzrettungCreateLinkAction
