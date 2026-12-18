import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Drone from '../../Models/Drone'
import { farmsFor, flightsFor } from '../../Support/dashboard'
import type { ContractorBillingRow, FleetAssetRecord, FleetBookingSlot } from '../../Support/fleet/maintenance'
import { buildContractorBillingCsv, detectFleetConflicts, evaluateAssetAirworthiness } from '../../Support/fleet/maintenance'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function defaultFleetAssets(now = new Date()): FleetAssetRecord[] {
  const in120Days = new Date(now.getTime() + 120 * 86_400_000).toISOString()
  return [
    {
      serial: 'OF-CLASSB-01',
      name: 'Workhorse Survey Class B',
      platform: 'drone_class_b',
      flightOrDriveHours: 64.5,
      hoursSinceLastInspection: 14.5,
      inspectionIntervalHours: 25,
      batteryCycles: 72,
      maxBatteryCycles: 250,
      operatorRegistrationId: 'DE-OP-OPENFARM-01',
      insuranceExpiresAt: in120Days,
    },
    {
      serial: 'OFR1-ROVER-01',
      name: 'OFR-1 Modular Ground Rover',
      platform: 'ofr1_rover',
      flightOrDriveHours: 112.0,
      hoursSinceLastInspection: 18.0,
      inspectionIntervalHours: 50,
      batteryCycles: 94,
      maxBatteryCycles: 1500,
      insuranceExpiresAt: in120Days,
      lastEstopTestAt: now.toISOString(),
    },
  ]
}

/**
 * `GET /api/fleet/summary`
 * Multi-farm contractor & cooperative fleet lifecycle and billable hectares summary.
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
      holdings = await farmsFor(Number(farmer.id))
    }
    const billing: ContractorBillingRow[] = await Promise.all(holdings.map(async (h) => {
      const flights = await flightsFor(h.id)
      const completed = flights.filter(f => f.status === 'complete')
      const billableHectares = Math.round(completed.reduce((sum, f) => sum + Number(f.hectares ?? 0), 0) * 10) / 10
      const rateEurPerHa = 18
      return {
        farmId: h.id,
        farmName: h.name,
        flightsCompleted: completed.length,
        billableHectares,
        rateEurPerHa,
        totalEur: Math.round(billableHectares * rateEurPerHa),
      }
    }))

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
      try {
        const drones = await Drone.whereIn('farm_id', holdingIds).orderBy('id', 'asc').get() as any[]
        rawAssets = drones.map((d) => {
          const totalHours = Number.isFinite(Number(d.flight_hours)) ? Math.max(0, Number(d.flight_hours)) : 0
          const recordedSinceInspection = d.hours_since_inspection !== undefined && d.hours_since_inspection !== null && Number.isFinite(Number(d.hours_since_inspection))
            ? Math.max(0, Number(d.hours_since_inspection))
            : totalHours
          const modelStr = String(d.model ?? '').toLowerCase()
          const platform: FleetAssetRecord['platform'] = modelStr.includes('rover') || modelStr.includes('ofr1')
            ? 'ofr1_rover'
            : modelStr.includes('class a')
              ? 'drone_class_a'
              : 'drone_class_b'
          return {
            serial: String(d.callsign ?? `DRONE-${d.id}`),
            name: String(d.model ?? d.callsign ?? `Drone #${d.id}`),
            platform,
            flightOrDriveHours: totalHours,
            hoursSinceLastInspection: Math.round(recordedSinceInspection * 10) / 10,
            inspectionIntervalHours: platform === 'ofr1_rover' ? 50 : 25,
            batteryCycles: Number.isFinite(Number(d.battery_cycles)) ? Math.max(0, Number(d.battery_cycles)) : 0,
            maxBatteryCycles: platform === 'ofr1_rover' ? 1500 : 250,
            operatorRegistrationId: d.operator_reg_id ? String(d.operator_reg_id) : undefined,
            insuranceExpiresAt: d.insurance_expires_at ? String(d.insurance_expires_at) : undefined,
            ...(platform === 'ofr1_rover' && d.last_estop_test_at ? { lastEstopTestAt: String(d.last_estop_test_at) } : {}),
          }
        })
      }
      catch {}
    }
    if (rawAssets.length === 0)
      rawAssets = defaultFleetAssets(now)

    const assets = rawAssets.map((asset) => {
      const airworthiness = evaluateAssetAirworthiness(asset)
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

    const rawSlots = request.get('slots')
    const slots: FleetBookingSlot[] = Array.isArray(rawSlots) ? rawSlots.slice(0, 200) : []
    const conflicts = detectFleetConflicts(slots)
    return Response.json(
      { ok: conflicts.length === 0, conflictCount: conflicts.length, conflicts },
      { status: conflicts.length === 0 ? 200 : 409, headers: PRIVATE_JSON },
    )
  },
})

export default FleetSummaryAction
