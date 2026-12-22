import { Buffer } from 'node:buffer'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { defineAssessment, jsonBodyOf, maybe, need } from '../../Support/assessment'
import { FARM_LOAD_PRIORITIES, optimizeFarmEnergySchedule } from '../../Support/fleet/energy-optimizer'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { EPIDEMIC_DISEASE_KINDS, evaluateBiosecurityQuarantine, HOLDING_LIVESTOCK_KINDS } from '../../Support/security/biosecurity-quarantine'
import { openFarmProblemResponse, sanitizeFieldEvidenceBinary } from '../../Support/security/evidence-sanitizer'
import { requireScopedHolding } from '../../Support/session'

export const BiosecurityEvaluateAction = defineAssessment({
  name: 'BiosecurityEvaluateAction',
  description: 'Evaluate ASF (ASP), Avian Influenza (HPAI), and Bluetongue (BTV-3) Sperrzone biosecurity protocols',
  path: '/api/security/biosecurity',
  limit: 'security-biosecurity',
  fields: {
    holdingName: maybe.string({ maxLength: 120 }),
    livestockKind: need.oneOf(HOLDING_LIVESTOCK_KINDS),
    disease: need.oneOf(EPIDEMIC_DISEASE_KINDS),
    distanceToOutbreakKm: need.number({ min: 0, max: 20_000 }),
    // Inside a zone, a protection nobody confirmed is a gap.
    wheelDisinfectionActive: maybe.boolean(),
    indoorHousingActive: maybe.boolean(),
    visitorLogEnforced: maybe.boolean(),
    doublePerimeterFenceIntact: maybe.boolean(),
  },
  evaluate: input => evaluateBiosecurityQuarantine({ ...input, holdingName: input.holdingName ?? '' }),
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

    const body = jsonBodyOf(request)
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

export const EnergyOptimizeAction = defineAssessment({
  name: 'EnergyOptimizeAction',
  description: 'Optimize deferrable farm electrical loads across Agri-PV surplus and EPEX SPOT hourly prices',
  path: '/api/fleet/energy-optimize',
  limit: 'fleet-energy-optimize',
  fields: {
    upsBatterySocPct: need.number({ min: 0, max: 100 }),
    slots: need.array(need.object({
      hour: need.integer({ min: 0, max: 23 }),
      epexEurMwh: need.number({ min: -10_000, max: 10_000 }),
      pvSurplusKw: need.number({ min: 0, max: 1_000_000 }),
    }), { minItems: 1, maxItems: 168 }),
    loads: need.array(need.object({
      loadId: need.string(),
      name: need.string(),
      powerKw: need.number({ min: 0.001, max: 1_000_000 }),
      durationHours: need.number({ min: 0.01, max: 168 }),
      priority: need.oneOf(FARM_LOAD_PRIORITIES),
    }), { minItems: 1, maxItems: 100 }),
  },
  evaluate: optimizeFarmEnergySchedule,
})

export default BiosecurityEvaluateAction
