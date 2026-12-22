import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { parseFlightResults, recordFlightResults } from '../../Support/flight-results'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { resolveApiKeyAccess } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, X-API-Key' }

type KeyAccess = { ok: true, farmId: number, keyId: string, headers: Record<string, string> } | { ok: false, response: Response }

/** Flights are reported by the operator's own system, so only a key the holding issued for it is accepted, never a session. */
function operatorKey(request: RequestInstance): KeyAccess {
  const key = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'flights:write')
  const headers = { ...PRIVATE_JSON, ...key.quotaHeaders }
  if (!key.valid || !key.farmId)
    return { ok: false, response: Response.json({ ok: false, message: key.reason ?? 'Send an API key with the flights:write scope.' }, { status: key.status ?? 401, headers }) }
  return { ok: true, farmId: key.farmId, keyId: key.keyId ?? 'api-key', headers }
}

export const OperatorFlightListAction = new Action({
  name: 'OperatorFlightListAction',
  description: 'List a holding\'s open flights, with the field each one covers',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('operator-flights', 60).per('minute')
    const access = operatorKey(request)
    if (!access.ok)
      return access.response
    const rows = await db.selectFrom('missions').innerJoin('fields', 'fields.id', '=', 'missions.field_id')
      .select(['missions.id as id', 'missions.purpose as purpose', 'missions.status as status', 'missions.planned_hectares as planned_hectares', 'missions.created_at as created_at',
        'fields.id as field_id', 'fields.name as field_name', 'fields.crop as crop', 'fields.hectares as hectares', 'fields.latitude as latitude', 'fields.longitude as longitude', 'fields.world_geometry as world_geometry'])
      .where('missions.farm_id', '=', access.farmId)
      .where('missions.status', 'in', ['scheduled', 'flying', 'processing'])
      .orderBy('missions.id', 'asc').limit(200).execute() as Array<Record<string, unknown>>
    const data = rows.map((row) => {
      let boundary: unknown = null
      try {
        boundary = row.world_geometry ? JSON.parse(String(row.world_geometry)) : null
      }
      catch {
        // A shape that cannot be read is reported as missing.
      }
      return {
        id: row.id, purpose: row.purpose, status: row.status, plannedHectares: row.planned_hectares, bookedAt: row.created_at,
        field: { id: row.field_id, name: row.field_name, crop: row.crop, hectares: row.hectares, latitude: row.latitude, longitude: row.longitude, boundary },
      }
    })
    return Response.json({ ok: true, data }, { headers: access.headers })
  },
})

export const OperatorFlightResultsAction = new Action({
  name: 'OperatorFlightResultsAction',
  description: 'Close an open flight with its outcome, findings and treatment map',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('operator-flight-results', 60).per('minute')
    const access = operatorKey(request)
    if (!access.ok)
      return access.response
    const missionId = holdingId(request.getParam('id'))
    if (!missionId)
      return Response.json({ ok: false, message: 'No such flight on this holding.' }, { status: 404, headers: access.headers })

    const body = (request as unknown as { jsonBody?: unknown }).jsonBody
    let results: ReturnType<typeof parseFlightResults>
    try {
      results = parseFlightResults(body)
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return Response.json({ ok: false, message: error.message }, { status: 422, headers: access.headers })
    }

    return await runWithIdempotency({
      scope: `flight-results:${access.farmId}:${missionId}`,
      owner: { farmId: access.farmId },
      key: readIdempotencyKey(request as unknown as { headers?: Headers | null }),
      payload: results,
      ttlSeconds: 86_400,
      execute: async () => {
        const recorded = await recordFlightResults(access.farmId, missionId, results)
        if (!recorded.ok)
          return Response.json({ ok: false, message: recorded.message }, { status: recorded.status, headers: access.headers })
        recordHoldingAudit(access.farmId, {
          actor: access.keyId,
          action: 'flight.results',
          target: `mission:${missionId}`,
          metadata: { outcome: recorded.status, findings: recorded.findings, forReview: recorded.forReview },
        })
        return Response.json({ ok: true, data: { missionId, ...recorded, ok: undefined } }, { headers: access.headers })
      },
    })
  },
})
