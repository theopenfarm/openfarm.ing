import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { AssessmentRefusal, assessmentRefusal, jsonBodyOf, need, parseAssessmentInput, publishRequest } from '../../Support/assessment'
import { holdingsForAction, refuseHolding, requestedHolding } from '../../Support/holding-request'
import type { FleetAssetRecord } from '../../Support/fleet/maintenance'
import { contractorBilling } from '../../Support/fleet/contractor-tickets'
import { buildContractorBillingCsv, detectFleetConflicts, evaluateAssetAirworthiness, fleetAssetFromDrone } from '../../Support/fleet/maintenance'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

const conflictFields = {
  slots: need.array(need.object({
    bookingId: need.string(),
    assetSerial: need.string(),
    farmId: need.integer({ min: 1 }),
    farmName: need.string(),
    startsAt: need.timestamp(),
    endsAt: need.timestamp(),
  }), { minItems: 1, maxItems: 200 }),
}

/**
 * `GET /api/fleet/summary`
 * Multi-farm contractor & cooperative fleet lifecycle, and the bill from completed contractor tickets.
 */
export const FleetSummaryAction = new Action({
  name: 'FleetSummaryAction',
  description: 'Return fleet airworthiness, maintenance status, and contractor multi-farm billing summary',
  method: 'GET',

  async handle(request: RequestInstance) {
    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'fleet:read')
    let holdings: Array<{ id: number, name: string }> = []
    let extraHeaders: Record<string, string> = {}

    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_JSON, ...apiKey.quotaHeaders } })
      holdings = [{ id: apiKey.farmId, name: `Holding #${apiKey.farmId}` }]
      extraHeaders = apiKey.quotaHeaders
    }
    else {
      const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
      if (!farmer?.id)
        return new Response(null, { status: 401, headers: PRIVATE_JSON })
      const requested = requestedHolding(request)
      if (!requested.ok)
        return refuseHolding(requested, request, '/dashboard?e=noholding', PRIVATE_JSON)
      const access = await holdingsForAction(request, farmer, 'fleet:read')
      // Staff name the holding they look at.
      holdings = access.ok ? access.reach.filter(holding => holding.fieldIds === null && (!holding.staff || requested.id !== null)) : []
      // An account without a holding has an empty fleet; a holding it names and may not read is refused.
      if (holdings.length === 0 && requested.id !== null)
        return Response.json({ ok: false, message: 'No holding in scope for this account.' }, { status: 403, headers: PRIVATE_JSON })
    }
    const billing = holdings.flatMap(contractorBilling)

    if (String(request.get('format') ?? '').toLowerCase() === 'csv') {
      return new Response(buildContractorBillingCsv(billing), {
        status: 200,
        headers: {
          ...PRIVATE_JSON,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="openfarming-fleet-billing.csv"',
        },
      })
    }

    const now = new Date()
    let rawAssets: FleetAssetRecord[] = []
    const holdingIds = holdings.map(h => h.id).filter(id => Number.isSafeInteger(id) && id > 0)
    if (holdingIds.length > 0) {
      const drones = await db.selectFrom('drones').selectAll().where('farm_id', 'in', holdingIds).orderBy('id', 'asc').execute() as Record<string, unknown>[]
      rawAssets = drones.map(d => fleetAssetFromDrone(d))
    }
    const assets = rawAssets.map((asset) => {
      const airworthiness = evaluateAssetAirworthiness(asset, now)
      return {
        ...asset,
        status: airworthiness.status,
        dispatchPermitted: airworthiness.dispatchPermitted,
        blockingReasons: airworthiness.blockingReasons,
        warnings: airworthiness.warnings,
        airworthiness,
      }
    })
    const airworthyCount = assets.filter(a => a.dispatchPermitted).length
    const groundedCount = assets.length - airworthyCount

    return Response.json({
      ok: true,
      data: {
        assets,
        airworthyCount,
        groundedCount,
        billing,
      },
    }, { headers: { ...PRIVATE_JSON, ...extraHeaders } })
  },
})

publishRequest('/api/fleet/conflicts', conflictFields)

/**
 * `POST /api/fleet/conflicts`
 * Checks proposed equipment booking slots across holdings for double-booking conflicts.
 */
export const FleetConflictsAction = new Action({
  name: 'FleetConflictsAction',
  description: 'Detect equipment double-booking conflicts across holdings',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('fleet-conflicts', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const parsed = parseAssessmentInput(conflictFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    let conflicts: ReturnType<typeof detectFleetConflicts>
    try {
      conflicts = detectFleetConflicts(parsed.input.slots)
    }
    catch (error) {
      if (error instanceof AssessmentRefusal)
        return assessmentRefusal({ error: error.message })
      throw error
    }
    return Response.json(
      { ok: conflicts.length === 0, conflictCount: conflicts.length, conflicts },
      { status: conflicts.length === 0 ? 200 : 409, headers: PRIVATE_JSON },
    )
  },
})

export default FleetSummaryAction
