import { Buffer } from 'node:buffer'
import { createPublicKey, verify } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { getEnrolledDevice } from '../../Support/security/edge-enrollment'
import { rateLimit } from '@stacksjs/router'
import { evaluateTractorBallast, IMPLEMENT_HITCH_TYPES } from '../../Support/fleet/tractor-ballast'
import { evaluateEquineWelfare } from '../../Support/herding/equine-welfare'
import { evaluateMilkingRobot } from '../../Support/herding/milking-robot'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateHoldingAbac, validateHoldingRedirect } from '../../Support/security/abac-bulkhead'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import {
  appendHoldingKeyTransparency,
  combineHoldingRecoveryShares,
  splitHoldingRecoveryKey,
  verifyHoldingKeyTransparency,
} from '../../Support/security/shamir-key-transparency'
import { requireScopedHolding } from '../../Support/session'

const splitFields = {
  secret: need.string({ maxLength: 4096 }),
  totalShares: need.integer({ min: 2, max: 32 }),
  threshold: need.integer({ min: 2, max: 32 }),
}

const combineFields = {
  shares: need.array(need.object({
    id: need.integer({ min: 1, max: 255 }),
    threshold: need.integer({ min: 2, max: 32 }),
    totalShares: maybe.integer({ min: 2, max: 32 }),
    commitmentHex: maybe.string(),
    dataHex: need.string({ maxLength: 8192 }),
  }), { minItems: 2, maxItems: 32 }),
}

const keyTransparencyFields = {
  deviceId: need.string(),
  publicKeyMaterial: need.string({ maxLength: 4096 }),
  action: need.oneOf(['register', 'rotate', 'revoke']),
  proofSignatureBase64Url: maybe.string({ maxLength: 1000 }),
}

export const EquineWelfareAction = defineAssessment({
  name: 'EquineWelfareAction',
  description: 'Evaluate German BMEL equine stall sizing, pasture fructan laminitis risk, ragwort, and FEC deworming',
  path: '/api/herding/equine-welfare',
  limit: 'herding-equine-welfare',
  fields: {
    withersHeightCm: need.number({ min: 50, max: 230 }),
    boxFloorAreaM2: need.number({ min: 0, max: 1000 }),
    dailyTurnoutHours: need.number({ min: 0, max: 24 }),
    overnightMinTempC: need.number({ min: -60, max: 50 }),
    morningSunny: need.boolean(),
    ragwortDetectedInPaddock: need.boolean(),
    fecalEggCountEpg: need.number({ min: 0, max: 100_000 }),
    metabolicLaminitisProne: need.boolean(),
  },
  evaluate: evaluateEquineWelfare,
})

export const MilkingRobotAction = defineAssessment({
  name: 'MilkingRobotAction',
  description: 'Evaluate AMS milking robot saturation, quarter conductivity mastitis alerts, and overdue fetch cows',
  path: '/api/herding/milking-robot',
  limit: 'herding-milking-robot',
  fields: {
    cowsAssignedToBox: need.integer({ min: 1, max: 500 }),
    dailyMilkingsCompleted: need.integer({ min: 0, max: 2000 }),
    robotFreeTimePct: need.number({ min: 0, max: 100 }),
    hoursSinceLongestCowMilking: need.number({ min: 0, max: 1000 }),
    quarterConductivityMsCm: need.number({ min: 0.1, max: 30 }),
    baselineConductivityMsCm: need.number({ min: 0.1, max: 30 }),
    cowYieldDropPct: need.number({ min: -100, max: 100 }),
  },
  evaluate: evaluateMilkingRobot,
})

export const TractorBallastAction = defineAssessment({
  name: 'TractorBallastAction',
  description: 'Optimize 4WD tractor static front/rear axle weight split, ballast kg, and annual diesel savings',
  path: '/api/fleet/tractor-ballast',
  limit: 'fleet-tractor-ballast',
  fields: {
    enginePowerKw: need.number({ min: 1, max: 1000 }),
    currentFrontAxleKg: need.number({ min: 1, max: 50_000 }),
    currentRearAxleKg: need.number({ min: 1, max: 50_000 }),
    hitchType: need.oneOf(IMPLEMENT_HITCH_TYPES),
    annualHeavyDraftHours: need.number({ min: 0, max: 8784 }),
    dieselEurPerLiter: maybe.number({ min: 0, max: 20, description: 'Without it no saving is quoted' }),
  },
  evaluate: evaluateTractorBallast,
})

export const ShamirEscrowAction = new Action({
  name: 'ShamirEscrowAction',
  description: 'Split or reconstruct a holding recovery seed using GF(256) Shamir Secret Sharing (k-of-n)',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-shamir-escrow', 20).per('hour')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    if (scoped.actor.apiKeyId) {
      return openFarmProblemResponse({
        status: 403,
        code: 'shamir_human_session_required',
        title: 'Authenticated holding owner session required',
        detail: 'Shamir recovery key escrow operations require an authenticated human holding session.',
      })
    }

    const body = jsonBodyOf(request)
    const asked = parseAssessmentInput({ operation: maybe.oneOf(['split', 'combine']) }, body)
    if (!asked.ok)
      return assessmentRefusal(asked)
    const actor = String(scoped.actor.email ?? `user:${scoped.actor.userId}`)
    try {
      if (asked.input.operation === 'combine') {
        const parsed = parseAssessmentInput(combineFields, body)
        if (!parsed.ok)
          return assessmentRefusal(parsed)
        const { shares } = parsed.input
        const recovered = combineHoldingRecoveryShares(shares)
        recordHoldingAudit(scoped.farmId, {
          actor,
          action: 'security.shamir_combined',
          target: `holding:${scoped.farmId}`,
          outcome: 'warn',
          metadata: { shareCount: shares.length, recoveredLength: recovered.length },
        })
        return Response.json({ ok: true, data: { recoveredLength: recovered.length, recovered } }, { headers: scoped.headers })
      }
      const parsed = parseAssessmentInput(splitFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      // The secret is split exactly as sent: a space at its end is part of it.
      const shares = splitHoldingRecoveryKey(String(body.secret), parsed.input.totalShares, parsed.input.threshold)
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'security.shamir_split',
        target: `holding:${scoped.farmId}`,
        outcome: 'warn',
        metadata: { totalShares: shares.length, threshold: parsed.input.threshold },
      })
      return Response.json({ ok: true, data: { shares } }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return openFarmProblemResponse({
        status: 422,
        code: 'shamir_invalid_parameters',
        title: 'Shamir secret-sharing parameters invalid',
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  },
})

export const KeyTransparencyListAction = new Action({
  name: 'KeyTransparencyListAction',
  description: 'Verify a holding append-only Key Transparency log against equivocation',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-kt-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response
    const data = verifyHoldingKeyTransparency(scoped.farmId)
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export const KeyTransparencyAppendAction = new Action({
  name: 'KeyTransparencyAppendAction',
  description: 'Append an edge device public-key registration, rotation, or revocation to the Key Transparency log',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-kt-append', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    if (scoped.accessVia !== 'owner' || scoped.actor.apiKeyId) {
      return openFarmProblemResponse({
        status: 403,
        code: 'kt_owner_required',
        title: 'Holding owner session required for Key Transparency writes',
        detail: 'Only the holding owner (human session) may append Key Transparency entries.',
      })
    }

    const parsed = parseAssessmentInput(keyTransparencyFields, jsonBodyOf(request))
    if (!parsed.ok) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_kt_entry',
        title: 'Invalid Key Transparency entry',
        detail: parsed.error,
      })
    }
    const { deviceId, publicKeyMaterial, action: rawAction, proofSignatureBase64Url: proofSig } = parsed.input

    const enrolled = getEnrolledDevice(scoped.farmId, deviceId)
    if (!enrolled) {
      return openFarmProblemResponse({
        status: 422,
        code: 'kt_device_not_enrolled',
        title: 'Device not enrolled on holding',
        detail: `No edge device "${deviceId}" is enrolled on holding #${scoped.farmId}.`,
      })
    }

    let verifyKeyPem: string
    if (publicKeyMaterial.includes('BEGIN PUBLIC KEY')) {
      try {
        const parsed = createPublicKey(publicKeyMaterial)
        if (parsed.asymmetricKeyType !== 'ed25519') {
          return openFarmProblemResponse({
            status: 422,
            code: 'invalid_kt_key_type',
            title: 'Unsupported public key type',
            detail: 'Key Transparency requires an Ed25519 SPKI public key PEM.',
          })
        }
        verifyKeyPem = rawAction === 'revoke' ? enrolled.publicKeyPem : publicKeyMaterial
      }
      catch {
        return openFarmProblemResponse({
          status: 422,
          code: 'invalid_kt_key',
          title: 'Invalid public key PEM',
          detail: 'Could not parse Ed25519 SPKI public key.',
        })
      }
    }
    else if (/^[a-f0-9]{64}$/i.test(publicKeyMaterial)) {
      verifyKeyPem = enrolled.publicKeyPem
    }
    else {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_kt_key',
        title: 'Invalid publicKeyMaterial',
        detail: 'Provide an Ed25519 SPKI PEM or 64-character SHA-256 fingerprint.',
      })
    }

    if (!proofSig) {
      return openFarmProblemResponse({
        status: 422,
        code: 'missing_kt_pop_signature',
        title: 'Proof-of-possession signature required',
        detail: 'Provide proofSignatureBase64Url signing the canonical Key Transparency append statement.',
      })
    }
    try {
      const challenge = Buffer.from(`openfarm.ing:kt-append:v1:${scoped.farmId}:${deviceId}:${rawAction}:${publicKeyMaterial}`, 'utf8')
      const sigBuf = Buffer.from(proofSig, 'base64url')
      if (sigBuf.length !== 64 || !verify(null, challenge, createPublicKey(verifyKeyPem), sigBuf)) {
        return openFarmProblemResponse({
          status: 403,
          code: 'invalid_kt_pop_signature',
          title: 'Key Transparency proof-of-possession failed',
          detail: 'Ed25519 proof-of-possession signature did not verify.',
        })
      }
    }
    catch {
      return openFarmProblemResponse({
        status: 403,
        code: 'invalid_kt_pop_signature',
        title: 'Key Transparency proof-of-possession failed',
        detail: 'Malformed Ed25519 proof-of-possession signature.',
      })
    }

    const entry = appendHoldingKeyTransparency({
      farmId: scoped.farmId,
      deviceId,
      publicKeyMaterial,
      action: rawAction,
      actor: String(scoped.actor.email ?? `user:${scoped.actor.userId}`),
    })
    return Response.json({ ok: true, data: entry }, { status: 201, headers: scoped.headers })
  },
})

export const AbacEvaluateAction = defineAssessment({
  name: 'AbacEvaluateAction',
  description: 'Evaluate explicit-deny holding ABAC policy and validate safe redirect URLs',
  path: '/api/security/abac-evaluate',
  limit: 'security-abac-eval',
  fields: {
    role: need.oneOf(['owner', 'manager', 'contractor', 'auditor', 'emergency_responder']),
    subjectFarmId: need.integer({ min: 1 }),
    resourceFarmId: need.integer({ min: 1 }),
    classification: need.oneOf(['public', 'internal', 'confidential', 'restricted_pii', 'critical_infra']),
    action: need.oneOf(['read', 'write', 'delete', 'emergency_halt', 'export_evidence']),
    // The policy denies where the answer turns on one of these and it was not sent.
    mfaVerified: maybe.boolean(),
    breakGlassActive: maybe.boolean(),
    insideGeofence: maybe.boolean(),
    legalHold: maybe.boolean(),
    localHour24: maybe.number({ min: 0, max: 24 }),
    redirectUrl: maybe.string({ maxLength: 2000 }),
  },
  evaluate: (input) => {
    const abac = evaluateHoldingAbac({
      subject: {
        role: input.role,
        farmId: input.subjectFarmId,
        mfaVerified: input.mfaVerified === true,
        breakGlassActive: input.breakGlassActive,
        insideGeofence: input.insideGeofence,
      },
      resource: { farmId: input.resourceFarmId, classification: input.classification, legalHold: input.legalHold },
      action: input.action,
      localHour24: input.localHour24,
    })
    return { abac, ...(input.redirectUrl ? { redirectCheck: validateHoldingRedirect(input.redirectUrl) } : {}) }
  },
})

export default EquineWelfareAction
