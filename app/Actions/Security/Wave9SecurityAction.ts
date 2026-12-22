import { Buffer } from 'node:buffer'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { defineAssessment, jsonBodyOf, MAX_REQUEST_TEXT, maybe, need } from '../../Support/assessment'
import { FARM_LOAD_PRIORITIES, optimizeFarmEnergySchedule } from '../../Support/fleet/energy-optimizer'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { EPIDEMIC_DISEASE_KINDS, evaluateBiosecurityQuarantine, HOLDING_LIVESTOCK_KINDS } from '../../Support/security/biosecurity-quarantine'
import { MAX_EVIDENCE_BYTES, openFarmProblemResponse, sanitizeFieldEvidenceBinary } from '../../Support/security/evidence-sanitizer'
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
    const base64 = typeof body.base64 === 'string' ? body.base64.replace(/\s/g, '') : ''
    if (!base64) {
      return openFarmProblemResponse({
        status: 422,
        code: 'missing_payload',
        title: 'Missing base64 binary payload',
        detail: 'Provide base64 field evidence bytes.',
      })
    }
    if (base64.length > MAX_REQUEST_TEXT) {
      return openFarmProblemResponse({
        status: 413,
        code: 'payload_too_large',
        title: 'Uploaded binary exceeds maximum size',
        detail: `Field evidence must not exceed ${MAX_EVIDENCE_BYTES / 1000} kB.`,
      })
    }
    // Decoding skips characters it does not know, which would check and hash a different file.
    if (base64.length % 4 !== 0 || !/^[A-Z0-9+/]+={0,2}$/i.test(base64)) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_base64',
        title: 'Unreadable base64 payload',
        detail: 'base64 must be the plain base64 text of the file, without a data: prefix.',
      })
    }
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    const result = sanitizeFieldEvidenceBinary(bytes, {
      stripExif: String(body.stripExif) !== 'false',
      includeBase64: String(body.includeBase64) === 'true',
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
