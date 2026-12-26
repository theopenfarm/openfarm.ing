import type { EdgeAuthResult } from '../../Support/security/edge-auth'
import type { SensorKind, SensorTriggerSignal } from '../../Support/security/fusion'
import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { holdingForAction, refuseHolding } from '../../Support/holding-request'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { answerEdge, authenticateEdgeRequest, EDGE_REPLAY_SECONDS } from '../../Support/security/edge-auth'
import { SENSOR_KINDS } from '../../Support/security/fusion'
import { ingestSecurityTriggers } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }
/** What a test of the alarm chain reports when the caller does not say. */
const TEST_SIGNAL = { sensor_name: 'Perimeter test trigger', kind: 'thermal_camera', zone_label: 'Test', subject: 'unknown_vehicle', confidence: 0.9 }

const given = (value: unknown) => value !== undefined && value !== null && String(value).trim() !== ''

const MAX_SIGNALS = 12

/** A signal that was not used, and why, so whoever set the dock up finds out. */
interface IgnoredSignal { index: number, reason: string }

/**
 * The signals that say what sensed something, where, and how sure it is. One
 * that leaves any of that out is not used, since guessing it would raise an
 * alarm nobody's sensor reported, and is named in the answer.
 */
function normalizeSignals(raw: unknown): { signals: SensorTriggerSignal[], ignored: IgnoredSignal[] } {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : [])
  const out: SensorTriggerSignal[] = []
  const ignored: IgnoredSignal[] = []
  for (const [index, item] of list.entries()) {
    const ignore = (reason: string) => ignored.push({ index, reason })
    if (index >= MAX_SIGNALS) {
      ignored.push({ index, reason: `Only the first ${MAX_SIGNALS} signals of a trigger are used.` })
      break
    }
    if (!item || typeof item !== 'object') {
      ignore('Not a signal.')
      continue
    }
    const rec = item as Record<string, unknown>
    const kind = String(rec.kind ?? '').trim().toLowerCase() as SensorKind
    if (!SENSOR_KINDS.includes(kind)) {
      ignore(`kind must be one of ${SENSOR_KINDS.join(', ')}.`)
      continue
    }
    const confidence = parseStrictFiniteNumber(rec.confidence, { min: 0, max: 1 })
    const zoneLabel = String(rec.zone_label ?? rec.zoneLabel ?? '').trim().slice(0, 120)
    if (confidence === null || !zoneLabel) {
      ignore('A zone_label and a confidence from 0 to 1 are required.')
      continue
    }
    out.push({
      sensorId: holdingId(rec.sensor_id ?? rec.sensorId) ?? undefined,
      sensorName: String(rec.sensor_name ?? rec.sensorName ?? kind).trim().slice(0, 120) || kind,
      kind,
      zoneLabel,
      subject: rec.subject ? String(rec.subject).trim().slice(0, 80) : undefined,
      confidence,
      readingValue: Number.isFinite(Number(rec.reading_value ?? rec.readingValue)) ? Number(rec.reading_value ?? rec.readingValue) : undefined,
      readingUnit: rec.reading_unit || rec.readingUnit ? String(rec.reading_unit ?? rec.readingUnit).slice(0, 24) : undefined,
      indoorOrCovered: Boolean(rec.indoor_or_covered ?? rec.indoorOrCovered),
      matchedIdentifier: rec.matched_identifier || rec.matchedIdentifier ? String(rec.matched_identifier ?? rec.matchedIdentifier).trim().slice(0, 120) : undefined,
    })
  }
  return { signals: out, ignored }
}

export default new Action({
  name: 'SecurityTriggerIngestAction',
  description: 'Ingest and fuse perimeter/asset sensor triggers from an edge dock or authenticated operator',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-trigger-ingest', 120).per('minute')
    const edge = await authenticateEdgeRequest(request)
    return await answerEdge(edge, () => ingest(request, edge))
  },
})

async function ingest(request: RequestInstance, edge: EdgeAuthResult): Promise<Response> {
  let targetFarmId: number | null = null
  let extraHeaders: Record<string, string> = {}
  let signedPayload: Record<string, unknown> | null = null

  if (edge.kind === 'refused')
    return edge.response
  if (edge.kind === 'edge') {
    targetFarmId = edge.farmId
    extraHeaders = edge.headers
    signedPayload = edge.payload
  }
  else {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard/security?e=trigger', PRIVATE_JSON)
    targetFarmId = access.farm.id
  }

  if (!targetFarmId)
    return Response.json({ ok: false, message: 'Valid holding ID required.' }, { status: 422, headers: PRIVATE_JSON })

  const readInput = (key: string): unknown =>
    signedPayload !== null ? signedPayload[key] : request.get(key)

  // `test` runs the whole alarm chain with a made-up signal. Without it, a
  // message that says nothing raises nothing.
  const isTest = ['1', 'true'].includes(String(readInput('test') ?? ''))
  const single = (key: keyof typeof TEST_SIGNAL) => given(readInput(key)) ? readInput(key) : isTest ? TEST_SIGNAL[key] : undefined
  const rawSignals = readInput('signals') ?? {
    sensor_name: single('sensor_name'),
    kind: single('kind'),
    zone_label: single('zone_label'),
    subject: single('subject'),
    confidence: single('confidence'),
    matched_identifier: readInput('matched_identifier') ?? undefined,
    indoor_or_covered: readInput('indoor_or_covered') === '1' || readInput('indoor_or_covered') === true,
  }
  const { signals, ignored } = normalizeSignals(rawSignals)
  if (ignored.length > 0)
    log.warn(`[security:trigger] farm ${targetFarmId} sent ${ignored.length} signal(s) that could not be used: ${ignored.map(item => item.reason.slice(0, 60)).join(' | ')}`)
  if (signals.length === 0)
    return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=trigger', targetFarmId), request) : Response.json({ ok: false, message: 'At least one signal with a known kind, a zone_label and a confidence from 0 to 1 is required. Send test: true to try the alarm chain without a sensor.', ignored }, { status: 422, headers: PRIVATE_JSON })

  const fieldId = holdingId(readInput('field_id'))
  if (fieldId === null && given(readInput('field_id'))) {
    return wantsHtml(request)
      ? seeOther(withFarmQuery('/dashboard/security?e=trigger', targetFarmId), request)
      : Response.json({ ok: false, message: 'field_id must be the number of one of the holding\'s fields. Leave it out for the whole holding.' }, { status: 422, headers: PRIVATE_JSON })
  }
  if (fieldId !== null) {
    try {
      const ownedField = await Field.where('id', fieldId).where('farm_id', targetFarmId).first()
      if (!ownedField) {
        return wantsHtml(request)
          ? seeOther(withFarmQuery('/dashboard/security?e=trigger', targetFarmId), request)
          : Response.json({ ok: false, message: 'Specified field_id does not belong to target holding.' }, { status: 403, headers: PRIVATE_JSON })
      }
    }
    catch (error) {
      // Without its field the incident would cover the whole holding. The
      // dock sends it again.
      log.error(`[security:trigger] field ${fieldId} could not be looked up: ${error instanceof Error ? error.message : String(error)}`)
      return wantsHtml(request)
        ? seeOther(withFarmQuery('/dashboard/security?e=trigger', targetFarmId), request)
        : Response.json({ ok: false, message: 'The field could not be looked up. Send the trigger again.' }, { status: 503, headers: { ...PRIVATE_JSON, 'Retry-After': '5' } })
    }
  }

  const windSpeedMs = parseStrictFiniteNumber(readInput('wind_speed_ms'), { min: 0, max: 100 })
  const rainMmH = parseStrictFiniteNumber(readInput('rain_mm_h'), { min: 0, max: 500 })
  const visibilityM = parseStrictFiniteNumber(readInput('visibility_m'), { min: 0, max: 50_000 })
  const weather = {
    windSpeedMs: windSpeedMs ?? undefined,
    rainMmH: rainMmH ?? undefined,
    visibilityM: visibilityM ?? undefined,
  }

  return await runWithIdempotency({
    scope: `security-trigger:${targetFarmId}`,
    owner: { farmId: targetFarmId },
    key: readIdempotencyKey(request as unknown as { headers?: Headers | null }),
    payload: { targetFarmId, fieldId, signals, weather },
    // As long as the signed request could still be sent again.
    ttlSeconds: EDGE_REPLAY_SECONDS,
    execute: async () => {
      const result = await ingestSecurityTriggers(targetFarmId, {
        signals,
        fieldId,
        weather,
      })

      if (!result.ok)
        return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/security?e=trigger', targetFarmId), request) : Response.json({ ok: false, message: result.error }, { status: result.status, headers: PRIVATE_JSON })

      if (wantsHtml(request))
        return seeOther(withFarmQuery('/dashboard/security?ok=trigger', targetFarmId), request)

      return Response.json({
        ok: true,
        incident: result.incident,
        repeated: result.repeated,
        decision: result.decision,
        deterrence: result.deterrence,
        ...(ignored.length > 0 ? { ignored } : {}),
      }, { status: result.repeated ? 200 : 201, headers: { ...PRIVATE_JSON, ...extraHeaders } })
    },
  })
}
