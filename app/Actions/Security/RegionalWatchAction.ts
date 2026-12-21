import type { RegionalAdvisoryCategory } from '../../Support/security/regional-watch'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { advisoryPosition, publishRegionalAdvisory, queryRegionalAdvisories } from '../../Support/security/regional-watch'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const VALID_CATEGORIES = new Set<RegionalAdvisoryCategory>([
  'predator_sighting',
  'rural_theft_pattern',
  'blight_outbreak',
  'herbicide_resistance',
  'biosecurity_zone',
])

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
    const targetFarm = await farmWithScope(farmer, holdingId(body.farm_id ?? request.get('farm_id') ?? request.get('farm')), 'security:write')
    if (!targetFarm)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'A holding you may publish security advisories for is required.' }, { status: 403, headers: PRIVATE_JSON })
    const targetFarmId = targetFarm.id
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
    const fields = await Field.where('farm_id', targetFarmId).get()
    const position = advisoryPosition(fields.map(f => ({ latitude: Number(f.latitude), longitude: Number(f.longitude) })), requested)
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
    recordHoldingAudit(targetFarmId, {
      actor: farmer.email || `user:${farmer.id}`,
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

export default RegionalAdvisoryListAction
