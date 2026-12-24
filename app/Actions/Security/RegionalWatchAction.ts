import type { RegionalAdvisoryCategory } from '../../Support/security/regional-watch'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { auditHoldingAction, holdingForAction, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { advisoryPosition, mayUseRegionalWatch, publishRegionalAdvisory, queryRegionalAdvisories, reportRegionalAdvisory, withdrawRegionalAdvisory } from '../../Support/security/regional-watch'
import { userFromNativeRequest } from '../../Support/session'
import { parseStoredTimestamp } from '../../Support/stored-time'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const VALID_CATEGORIES = new Set<RegionalAdvisoryCategory>([
  'predator_sighting',
  'rural_theft_pattern',
  'blight_outbreak',
  'herbicide_resistance',
  'biosecurity_zone',
])

/** Why this person may not warn neighbours yet, or null when they may. */
async function notYet(request: RequestInstance, farmer: { emailVerified?: boolean }, farmId: number): Promise<Response | null> {
  const farm = await Farm.where('id', farmId).first() as { created_at?: string } | null
  const may = mayUseRegionalWatch({ createdAtMs: parseStoredTimestamp(farm?.created_at), emailConfirmed: Boolean(farmer.emailVerified) })
  if (may === 'ok')
    return null
  if (wantsHtml(request))
    return seeOther(withFarmQuery(`/dashboard/security?e=regional_${may}`, farmId), request)
  return Response.json({ ok: false, message: may === 'email' ? 'Confirm your email address first.' : 'A new holding can warn its neighbours after three days.' }, { status: 403, headers: PRIVATE_JSON })
}

/** The first of the holding's fields that is on the map. */
async function placeOf(farmId: number, requested: { latitude: number, longitude: number } | null = null) {
  const fields = await Field.where('farm_id', farmId).get()
  return advisoryPosition(fields.map(f => ({ latitude: Number(f.latitude), longitude: Number(f.longitude) })), requested)
}

export const RegionalAdvisoryListAction = new Action({
  name: 'RegionalAdvisoryListAction',
  description: 'Query anonymized 5 km geohashed regional predator, theft, and biosecurity advisories',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('regional-watch-list', 60).per('minute')
    const latRaw = request.get('lat') ?? request.get('latitude')
    const lonRaw = request.get('lon') ?? request.get('longitude')
    const lat = latRaw === undefined || latRaw === null || latRaw === '' ? Number.NaN : Number(latRaw)
    const lon = lonRaw === undefined || lonRaw === null || lonRaw === '' ? Number.NaN : Number(lonRaw)
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180)
      return Response.json({ ok: false, message: 'Provide valid latitude and longitude.' }, { status: 422 })

    return Response.json({ ok: true, data: queryRegionalAdvisories(lat, lon) })
  },
})

export const RegionalAdvisoryCreateAction = new Action({
  name: 'RegionalAdvisoryCreateAction',
  description: 'Publish an anonymized 5 km geohashed Rural Watch or biosecurity advisory (zero PII)',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('regional-watch-create', 20).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const targetFarmId = access.farm.id
    const refused = await notYet(request, farmer, targetFarmId)
    if (refused)
      return refused
    const catRaw = String(body.category ?? request.get('category') ?? 'predator_sighting').trim() as RegionalAdvisoryCategory
    const sevRaw = String(body.severity ?? request.get('severity') ?? 'warning').trim()
    const summary = String(body.summary ?? request.get('summary') ?? '').trim()

    if (!summary || summary.length < 5)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=regional', targetFarmId), request) : Response.json({ ok: false, message: 'Provide an advisory summary.' }, { status: 422, headers: PRIVATE_JSON })

    // An advisory sits where the holding farms: near one of its own mapped
    // fields, never at a point anyone could name.
    const latRaw = body.latitude ?? request.get('latitude')
    const lonRaw = body.longitude ?? request.get('longitude')
    const requested = latRaw === undefined || latRaw === null || latRaw === '' || lonRaw === undefined || lonRaw === null || lonRaw === ''
      ? null
      : { latitude: Number(latRaw), longitude: Number(lonRaw) }
    const position = await placeOf(targetFarmId, requested)
    if (!position) {
      return wantsHtml(request)
        ? seeOther(withFarmQuery('/dashboard/security?e=regional_place', targetFarmId), request)
        : Response.json({ ok: false, message: 'Advisories are placed within 10 km of one of the holding\'s mapped fields.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const advisory = publishRegionalAdvisory({
      farmId: targetFarmId,
      latitude: position.latitude,
      longitude: position.longitude,
      category: VALID_CATEGORIES.has(catRaw) ? catRaw : 'predator_sighting',
      severity: (['info', 'warning', 'critical'].includes(sevRaw) ? sevRaw : 'warning') as 'info' | 'warning' | 'critical',
      summary,
    })
    auditHoldingAction(request, farmer, targetFarmId, {
      action: 'regional_watch.advisory_published',
      target: advisory.category,
      outcome: 'allow',
      metadata: { severity: advisory.severity, geohash: advisory.geohash5 },
    })

    if (wantsHtml(request))
      return seeOther(withFarmQuery('/dashboard/security?ok=regional', targetFarmId), request)

    return Response.json({ ok: true, data: advisory }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const RegionalAdvisoryActionAction = new Action({
  name: 'RegionalAdvisoryActionAction',
  description: 'Report a neighbour\'s advisory as wrong, or take back one of this holding\'s own',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('regional-watch-action', 30).per('hour')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const farmId = access.farm.id

    const op = String(request.get('op') ?? '')
    const advisoryId = String(request.getParam('id') ?? '')
    if (op !== 'report' && op !== 'remove')
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=regional', farmId), request) : Response.json({ ok: false, message: 'op must be report or remove.' }, { status: 422, headers: PRIVATE_JSON })
    if (op === 'report') {
      const refused = await notYet(request, farmer, farmId)
      if (refused)
        return refused
    }
    const place = op === 'report' ? await placeOf(farmId) : null
    const done = op === 'remove' ? withdrawRegionalAdvisory(farmId, advisoryId) : place ? reportRegionalAdvisory(farmId, place, advisoryId) : false
    if (done)
      auditHoldingAction(request, farmer, farmId, { action: op === 'remove' ? 'regional_watch.advisory_removed' : 'regional_watch.advisory_reported', target: advisoryId, outcome: 'allow' })
    if (wantsHtml(request))
      return seeOther(withFarmQuery(`/dashboard/security?${done ? `ok=regional_${op}` : 'e=regional_gone'}`, farmId), request)
    return Response.json({ ok: done, ...(done ? {} : { message: 'No such advisory near this holding.' }) }, { status: done ? 200 : 404, headers: PRIVATE_JSON })
  },
})

export default RegionalAdvisoryListAction
