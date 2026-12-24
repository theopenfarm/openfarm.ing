import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingForAction } from '../../Support/holding-request'
import { analyzeAndRecordFlightBlackbox, DuplicateFlightError, groundedAircraft, listFlightBlackboxRecords, releaseGrounding } from '../../Support/fleet/flight-blackbox'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const FlightBlackboxListAction = new Action({
  name: 'FlightBlackboxListAction',
  description: 'List sealed EASA AMC1 UAS.SPEC.050 post-flight black-box records for an owned holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-blackbox-list', 60).per('minute')
    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'fleet:read')
    let farmId: number | null = null
    let extraHeaders: Record<string, string> = {}

    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_JSON, ...apiKey.quotaHeaders } })
      farmId = apiKey.farmId
      extraHeaders = apiKey.quotaHeaders
    }
    else {
      const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
      if (!farmer?.id)
        return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
      const access = await holdingForAction(request, farmer, 'fleet:read')
      if (!access.ok)
        return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
      farmId = access.farm.id
    }

    if (!farmId)
      return Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const logs = listFlightBlackboxRecords(farmId)
    const offset = Math.max(0, Math.floor(Number(request.get('offset')) || 0))
    const grounded = groundedAircraft(farmId)
    return Response.json({ ok: true, data: logs.slice(offset, offset + 100), total: logs.length, grounded }, { headers: { ...PRIVATE_JSON, ...extraHeaders } })
  },
})

export const FlightBlackboxIngestAction = new Action({
  name: 'FlightBlackboxIngestAction',
  description: 'Ingest post-flight drone/rover black-box summary, detect hardware anomalies, and seal EASA logbook entry',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-blackbox-ingest', 120).per('minute')
    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'edge:ingest')
    let farmId: number | null = null
    let extraHeaders: Record<string, string> = {}

    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_JSON, ...apiKey.quotaHeaders } })
      farmId = apiKey.farmId
      extraHeaders = apiKey.quotaHeaders
    }
    else {
      if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
        return sameOriginRejection()
      const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
      if (!farmer?.id)
        return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
      const access = await holdingForAction(request, farmer, 'fleet:write')
      if (!access.ok)
        return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
      farmId = access.farm.id
    }

    if (!farmId)
      return Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const serial = String(body.assetSerial ?? request.get('asset_serial') ?? '').trim()
    if (!serial)
      return Response.json({ ok: false, message: 'Provide assetSerial.' }, { status: 422, headers: PRIVATE_JSON })

    if (body.operation === 'inspection') {
      if (apiKey.matched)
        return new Response(null, { status: 403, headers: PRIVATE_JSON })
      const inspector = await userFromNativeRequest(request as unknown as { headers: Headers })
      const logId = String(body.logId ?? '')
      const released = releaseGrounding(farmId, serial, logId, { id: Number(inspector?.id), label: String(inspector?.email ?? '') }, String(body.evidence ?? ''))
      if (!released.ok) {
        const status = released.reason === 'no_such_hold' ? 404 : released.reason === 'already_released' ? 409 : 422
        return Response.json({ ok: false, reason: released.reason }, { status, headers: PRIVATE_JSON })
      }
      recordHoldingAudit(farmId, {
        actor: String(inspector?.email ?? `user:${inspector?.id}`),
        action: 'fleet.grounding_released',
        target: `aircraft:${serial}`,
        metadata: { logId },
      })
      return Response.json({ ok: true }, { headers: PRIVATE_JSON })
    }
    const reading = (value: unknown): number => {
      if (typeof value === 'number')
        return Number.isFinite(value) ? value : Number.NaN
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!trimmed)
          return Number.NaN
        const n = Number(trimmed)
        return Number.isFinite(n) ? n : Number.NaN
      }
      return Number.NaN
    }
    const rawFlightId = body.flightId ?? request.get('flight_id')
    const rawFlownAt = body.flownAt ?? request.get('flown_at')
    let record
    try {
      record = analyzeAndRecordFlightBlackbox({
        farmId,
        assetSerial: serial,
        flightId: typeof rawFlightId === 'string' && rawFlightId.trim() ? rawFlightId.trim() : undefined,
        missionPurpose: String(body.missionPurpose ?? request.get('mission_purpose') ?? ''),
        durationMinutes: reading(body.durationMinutes ?? request.get('duration_minutes')),
        maxCellVoltageSagV: reading(body.maxCellVoltageSagV ?? request.get('max_cell_voltage_sag_v')),
        maxMotorTempDeltaC: reading(body.maxMotorTempDeltaC ?? request.get('max_motor_temp_delta_c')),
        rmsVibrationMs2: reading(body.rmsVibrationMs2 ?? request.get('rms_vibration_ms2')),
        rtkFixLossPercent: reading(body.rtkFixLossPercent ?? request.get('rtk_fix_loss_percent')),
        minBatteryReservePercent: reading(body.minBatteryReservePercent ?? request.get('min_battery_reserve_percent')),
        flownAt: typeof rawFlownAt === 'string' && rawFlownAt.trim() ? rawFlownAt.trim() : undefined,
      })
    }
    catch (error) {
      if (error instanceof DuplicateFlightError)
        return Response.json({ ok: false, message: error.message }, { status: 409, headers: PRIVATE_JSON })
      if (error instanceof RangeError)
        return Response.json({ ok: false, message: error.message }, { status: 422, headers: PRIVATE_JSON })
      throw error
    }

    return Response.json({ ok: true, data: record }, { status: 201, headers: { ...PRIVATE_JSON, ...extraHeaders } })
  },
})

export default FlightBlackboxListAction
