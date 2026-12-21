import type { EpidemicDiseaseKind, HoldingLivestockKind } from '../../Support/security/biosecurity-quarantine'
import { Buffer } from 'node:buffer'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { optimizeFarmEnergySchedule } from '../../Support/fleet/energy-optimizer'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateBiosecurityQuarantine } from '../../Support/security/biosecurity-quarantine'
import { openFarmProblemResponse, sanitizeFieldEvidenceBinary } from '../../Support/security/evidence-sanitizer'
import { requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const BiosecurityEvaluateAction = new Action({
  name: 'BiosecurityEvaluateAction',
  description: 'Evaluate ASF (ASP), Avian Influenza (HPAI), and Bluetongue (BTV-3) Sperrzone biosecurity protocols',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-biosecurity', 60).per('minute')
    const body = getBody(request)
    const data = evaluateBiosecurityQuarantine({
      holdingName: String(body.holdingName ?? 'Open Farming Holding'),
      livestockKind: (body.livestockKind ?? 'pigs') as HoldingLivestockKind,
      disease: (body.disease ?? 'african_swine_fever') as EpidemicDiseaseKind,
      distanceToOutbreakKm: Number(body.distanceToOutbreakKm ?? 8),
      wheelDisinfectionActive: Boolean(body.wheelDisinfectionActive),
      indoorHousingActive: Boolean(body.indoorHousingActive),
      visitorLogEnforced: body.visitorLogEnforced !== false,
      doublePerimeterFenceIntact: Boolean(body.doublePerimeterFenceIntact),
    })
    return Response.json({ ok: true, data })
  },
})

export const EvidenceSanitizeAction = new Action({
  name: 'EvidenceSanitizeAction',
  description: 'Verify binary magic bytes, reject polyglot scripts, and strip JPEG EXIF GPS metadata',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-evidence-sanitize', 40).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const base64 = String(body.base64 ?? '').trim()
    if (!base64) {
      return openFarmProblemResponse({
        status: 422,
        code: 'missing_payload',
        title: 'Missing base64 binary payload',
        detail: 'Provide base64 field evidence bytes.',
      })
    }
    // Cap base64 payload before decoding (~16 MiB raw max) to prevent memory DoS
    if (base64.length > 22_000_000) {
      return openFarmProblemResponse({
        status: 413,
        code: 'payload_too_large',
        title: 'Uploaded binary exceeds maximum size',
        detail: 'Field evidence payload must not exceed 16 MiB.',
      })
    }
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    const result = sanitizeFieldEvidenceBinary(bytes, {
      stripExif: body.stripExif !== false,
      includeBase64: Boolean(body.includeBase64),
    })
    if (!result.allowed) {
      return openFarmProblemResponse({
        status: 422,
        code: result.reason ?? 'invalid_binary',
        title: 'Uploaded binary rejected',
        detail: `Evidence binary failed inspection (${result.reason ?? 'unknown'}).`,
      })
    }
    return Response.json({ ok: true, data: result }, { headers: scoped.headers })
  },
})

export const EnergyOptimizeAction = new Action({
  name: 'EnergyOptimizeAction',
  description: 'Optimize deferrable farm electrical loads across Agri-PV surplus and EPEX SPOT hourly prices',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-energy-optimize', 60).per('minute')
    const body = getBody(request)
    // A schedule is made for the holding's own loads, battery and prices; none is assumed.
    if (!Array.isArray(body.loads) || body.loads.length === 0 || !Array.isArray(body.slots) || body.slots.length === 0
      || body.upsBatterySocPct === undefined || body.upsBatterySocPct === null || String(body.upsBatterySocPct).trim() === '')
      return Response.json({ ok: false, error: 'Required: loads, slots (hourly prices and solar surplus) and upsBatterySocPct.' }, { status: 422 })
    try {
      const data = optimizeFarmEnergySchedule({
        upsBatterySocPct: Number(body.upsBatterySocPct),
        slots: body.slots.slice(0, 168),
        loads: body.loads.slice(0, 100),
      })
      return Response.json({ ok: true, data })
    }
    catch (error) {
      if (error instanceof RangeError)
        return Response.json({ ok: false, error: error.message }, { status: 422 })
      throw error
    }
  },
})

export default BiosecurityEvaluateAction
