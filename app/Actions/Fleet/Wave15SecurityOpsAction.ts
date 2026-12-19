import type { ImplementHitchType } from '../../Support/fleet/tractor-ballast'
import type { HoldingAbacRequest } from '../../Support/security/abac-bulkhead'
import type { HoldingShamirShare } from '../../Support/security/shamir-key-transparency'
import { Buffer } from 'node:buffer'
import { createPublicKey, verify } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { getEnrolledDevice } from '../../Support/security/edge-enrollment'
import { rateLimit } from '@stacksjs/router'
import { evaluateTractorBallast } from '../../Support/fleet/tractor-ballast'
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

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const EquineWelfareAction = new Action({
  name: 'EquineWelfareAction',
  description: 'Evaluate German BMEL equine stall sizing, pasture fructan laminitis risk, ragwort, and FEC deworming',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-equine-welfare', 60).per('minute')
    const body = getBody(request)
    const data = evaluateEquineWelfare({
      withersHeightCm: Number(body.withersHeightCm ?? 168),
      boxFloorAreaM2: Number(body.boxFloorAreaM2 ?? 12.5),
      dailyTurnoutHours: Number(body.dailyTurnoutHours ?? 6),
      overnightMinTempC: Number(body.overnightMinTempC ?? 6),
      morningSunny: body.morningSunny !== false,
      ragwortDetectedInPaddock: Boolean(body.ragwortDetectedInPaddock),
      fecalEggCountEpg: Number(body.fecalEggCountEpg ?? 120),
      metabolicLaminitisProne: Boolean(body.metabolicLaminitisProne),
    })
    return Response.json({ ok: true, data })
  },
})

export const MilkingRobotAction = new Action({
  name: 'MilkingRobotAction',
  description: 'Evaluate AMS milking robot saturation, quarter conductivity mastitis alerts, and overdue fetch cows',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-milking-robot', 60).per('minute')
    const body = getBody(request)
    const data = evaluateMilkingRobot({
      cowsAssignedToBox: Number(body.cowsAssignedToBox ?? 58),
      dailyMilkingsCompleted: Number(body.dailyMilkingsCompleted ?? 162),
      robotFreeTimePct: Number(body.robotFreeTimePct ?? 18),
      hoursSinceLongestCowMilking: Number(body.hoursSinceLongestCowMilking ?? 11.5),
      quarterConductivityMsCm: Number(body.quarterConductivityMsCm ?? 5.1),
      baselineConductivityMsCm: Number(body.baselineConductivityMsCm ?? 4.9),
      cowYieldDropPct: Number(body.cowYieldDropPct ?? 4),
    })
    return Response.json({ ok: true, data })
  },
})

export const TractorBallastAction = new Action({
  name: 'TractorBallastAction',
  description: 'Optimize 4WD tractor static front/rear axle weight split, ballast kg, and annual diesel savings',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-tractor-ballast', 60).per('minute')
    const body = getBody(request)
    const data = evaluateTractorBallast({
      enginePowerKw: Number(body.enginePowerKw ?? 185),
      currentFrontAxleKg: Number(body.currentFrontAxleKg ?? 3400),
      currentRearAxleKg: Number(body.currentRearAxleKg ?? 6600),
      hitchType: (body.hitchType ?? 'semi_mounted_pulled') as ImplementHitchType,
      annualHeavyDraftHours: Number(body.annualHeavyDraftHours ?? 420),
      dieselEurPerLiter: body.dieselEurPerLiter !== undefined ? Number(body.dieselEurPerLiter) : 1.55,
    })
    return Response.json({ ok: true, data })
  },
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

    const body = getBody(request)
    const actor = String(scoped.actor.email ?? `user:${scoped.actor.userId}`)
    try {
      if (String(body.operation ?? 'split') === 'combine') {
        const shares = Array.isArray(body.shares) ? body.shares.slice(0, 32) as HoldingShamirShare[] : []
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
      const shares = splitHoldingRecoveryKey(
        String(body.secret ?? ''),
        Number(body.totalShares ?? 3),
        Number(body.threshold ?? 2),
      )
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'security.shamir_split',
        target: `holding:${scoped.farmId}`,
        outcome: 'warn',
        metadata: { totalShares: shares.length, threshold: shares[0]?.threshold ?? 2 },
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

    const body = getBody(request)
    const deviceId = String(body.deviceId ?? '').trim()
    const publicKeyMaterial = String(body.publicKeyMaterial ?? '').trim()
    const rawAction = String(body.action ?? 'register')
    const proofSig = String(body.proofSignatureBase64Url ?? '').trim()
    if (!deviceId || !publicKeyMaterial || !['register', 'rotate', 'revoke'].includes(rawAction)) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_kt_entry',
        title: 'Invalid Key Transparency entry',
        detail: 'Provide enrolled deviceId, valid Ed25519 publicKeyMaterial, and action in register|rotate|revoke.',
      })
    }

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
      action: rawAction as 'register' | 'rotate' | 'revoke',
      actor: String(scoped.actor.email ?? `user:${scoped.actor.userId}`),
    })
    return Response.json({ ok: true, data: entry }, { status: 201, headers: scoped.headers })
  },
})

export const AbacEvaluateAction = new Action({
  name: 'AbacEvaluateAction',
  description: 'Evaluate explicit-deny holding ABAC policy and validate safe redirect URLs',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-abac-eval', 60).per('minute')
    const body = getBody(request)
    const VALID_ROLES = new Set(['owner', 'manager', 'contractor', 'auditor', 'emergency_responder'])
    const VALID_CLASSES = new Set(['public', 'internal', 'confidential', 'restricted_pii', 'critical_infra'])
    const VALID_ACTIONS = new Set(['read', 'write', 'delete', 'emergency_halt', 'export_evidence'])
    const role = String(body.role ?? 'contractor')
    const classification = String(body.classification ?? 'internal')
    const action = String(body.action ?? 'read')
    if (!VALID_ROLES.has(role) || !VALID_CLASSES.has(classification) || !VALID_ACTIONS.has(action)) {
      return Response.json({ ok: false, error: 'Invalid ABAC role, classification, or action.' }, { status: 422 })
    }
    const abac = evaluateHoldingAbac({
      subject: {
        role: role as HoldingAbacRequest['subject']['role'],
        farmId: Number(body.subjectFarmId ?? 1),
        mfaVerified: Boolean(body.mfaVerified),
        breakGlassActive: Boolean(body.breakGlassActive),
        insideGeofence: body.insideGeofence !== false,
      },
      resource: {
        farmId: Number(body.resourceFarmId ?? 1),
        classification: classification as HoldingAbacRequest['resource']['classification'],
        legalHold: Boolean(body.legalHold),
      },
      action: action as HoldingAbacRequest['action'],
      localHour24: body.localHour24 !== undefined ? Number(body.localHour24) : 12,
    })
    const redirectCheck = body.redirectUrl !== undefined
      ? validateHoldingRedirect(String(body.redirectUrl))
      : undefined
    return Response.json({ ok: true, data: { abac, ...(redirectCheck ? { redirectCheck } : {}) } })
  },
})

export default EquineWelfareAction
