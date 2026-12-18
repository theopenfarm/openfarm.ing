import type { SensorKind, SensorTriggerSignal } from '../../Support/security/fusion'
import process from 'node:process'
import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { ingestSecurityTriggers } from '../../Support/security/incidents'
import { verifySensorIngestSignature } from '../../Support/security/privacy'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }
const VALID_KINDS = new Set<SensorKind>([
  'thermal_camera',
  'gate_contact',
  'fence_energiser',
  'fuel_ultrasonic',
  'rtk_tamper',
  'copper_loop',
  'machinery_tracker',
  'chemical_store',
  'fire_thermal',
  'seismic_radar',
  'acoustic_node',
  'dock_tamper',
  'ups_power',
  'guardian_collar',
])

function normalizeSignals(raw: unknown): SensorTriggerSignal[] {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : [])
  const out: SensorTriggerSignal[] = []
  for (const item of list.slice(0, 12)) {
    if (!item || typeof item !== 'object')
      continue
    const rec = item as Record<string, unknown>
    const kind = String(rec.kind ?? 'thermal_camera').trim().toLowerCase() as SensorKind
    if (!VALID_KINDS.has(kind))
      continue
    const confidence = Number(rec.confidence ?? 0.85)
    out.push({
      sensorId: holdingId(rec.sensor_id ?? rec.sensorId) ?? undefined,
      sensorName: String(rec.sensor_name ?? rec.sensorName ?? kind).trim().slice(0, 120) || kind,
      kind,
      zoneLabel: String(rec.zone_label ?? rec.zoneLabel ?? 'Yard').trim().slice(0, 120) || 'Yard',
      subject: rec.subject ? String(rec.subject).trim().slice(0, 80) : undefined,
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.85,
      readingValue: Number.isFinite(Number(rec.reading_value ?? rec.readingValue)) ? Number(rec.reading_value ?? rec.readingValue) : undefined,
      readingUnit: rec.reading_unit || rec.readingUnit ? String(rec.reading_unit ?? rec.readingUnit).slice(0, 24) : undefined,
      indoorOrCovered: Boolean(rec.indoor_or_covered ?? rec.indoorOrCovered),
      matchedIdentifier: rec.matched_identifier || rec.matchedIdentifier ? String(rec.matched_identifier ?? rec.matchedIdentifier).trim().slice(0, 120) : undefined,
    })
  }
  return out
}

export default new Action({
  name: 'SecurityTriggerIngestAction',
  description: 'Ingest and fuse perimeter/asset sensor triggers from an edge dock or authenticated operator',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-trigger-ingest', 120).per('minute')

    const headers = (request as unknown as { headers?: Headers }).headers
    const sigHeader = headers?.get?.('x-openfarming-signature') ?? null
    const tsHeader = headers?.get?.('x-openfarming-timestamp') ?? null
    const edgeSecret = String(process.env.SECURITY_EDGE_WEBHOOK_SECRET || (env as unknown as Record<string, unknown>).SECURITY_EDGE_WEBHOOK_SECRET || '').trim()

    let targetFarmId: number | null = null
    let extraHeaders: Record<string, string> = {}

    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'edge:ingest')
    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_JSON, ...apiKey.quotaHeaders } })
      targetFarmId = apiKey.farmId
      extraHeaders = apiKey.quotaHeaders
    }
    else if (sigHeader && tsHeader && edgeSecret) {
      const rawBody = typeof (request as { clone?: () => Request }).clone === 'function'
        ? await (request as unknown as Request).clone().text().catch(() => '')
        : JSON.stringify((request as { jsonBody?: unknown }).jsonBody ?? {})
      if (!verifySensorIngestSignature({ secret: edgeSecret, timestampHeader: tsHeader, signatureHeader: sigHeader, rawBody }))
        return Response.json({ ok: false, message: 'Invalid sensor ingest signature.' }, { status: 401, headers: PRIVATE_JSON })
      targetFarmId = holdingId(request.get('farm_id'))
    }
    else {
      if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
        return sameOriginRejection()

      const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
      if (!farmer?.id)
        return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

      const ownedIds = await farmIdsFor(Number(farmer.id))
      if (ownedIds.length === 0)
        return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

      const primary = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
      targetFarmId = primary?.id ?? null
    }

    if (!targetFarmId)
      return Response.json({ ok: false, message: 'Valid holding ID required.' }, { status: 422, headers: PRIVATE_JSON })

    const rawSignals = request.get('signals') ?? {
      sensor_name: request.get('sensor_name') ?? 'Perimeter test trigger',
      kind: request.get('kind') ?? 'thermal_camera',
      zone_label: request.get('zone_label') ?? 'North yard gate',
      subject: request.get('subject') ?? 'unknown_vehicle',
      confidence: request.get('confidence') ?? 0.9,
      matched_identifier: request.get('matched_identifier') ?? undefined,
      indoor_or_covered: request.get('indoor_or_covered') === '1' || request.get('indoor_or_covered') === true,
    }
    const signals = normalizeSignals(rawSignals)
    if (signals.length === 0)
      return wantsHtml(request) ? seeOther('/dashboard/security?e=trigger', request) : Response.json({ ok: false, message: 'At least one valid sensor signal is required.' }, { status: 422, headers: PRIVATE_JSON })

    const fieldId = holdingId(request.get('field_id'))
    const weather = {
      windSpeedMs: Number.isFinite(Number(request.get('wind_speed_ms'))) ? Number(request.get('wind_speed_ms')) : undefined,
      rainMmH: Number.isFinite(Number(request.get('rain_mm_h'))) ? Number(request.get('rain_mm_h')) : undefined,
      visibilityM: Number.isFinite(Number(request.get('visibility_m'))) ? Number(request.get('visibility_m')) : undefined,
    }

    return await runWithIdempotency({
      scope: `security-trigger:${targetFarmId}`,
      key: readIdempotencyKey(request as unknown as { headers?: Headers | null }),
      payload: { targetFarmId, fieldId, signals, weather },
      ttlSeconds: 300,
      execute: async () => {
        const result = await ingestSecurityTriggers(targetFarmId, {
          signals,
          fieldId,
          weather,
        })

        if (!result.ok)
          return wantsHtml(request) ? seeOther('/dashboard/security?e=trigger', request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

        if (wantsHtml(request))
          return seeOther('/dashboard/security?ok=trigger', request)

        return Response.json({
          ok: true,
          incident: result.incident,
          decision: result.decision,
          deterrence: result.deterrence,
        }, { status: 201, headers: { ...PRIVATE_JSON, ...extraHeaders } })
      },
    })
  },
})
