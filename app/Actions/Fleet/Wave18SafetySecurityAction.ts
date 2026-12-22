import type { HoldingMacaroon } from '../../Support/security/macaroon-delegation'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateNozzleCalibration, MAX_NOZZLES } from '../../Support/fleet/nozzle-calibration'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateBarnFireAndLightning } from '../../Support/security/barn-fire-lightning'
import { CHAOS_DRILL_SCENARIOS, runCyberPhysicalChaosDrill } from '../../Support/security/chaos-drill'
import { evaluateFenceEnergizer } from '../../Support/security/fence-energizer'
import {
  attenuateHoldingMacaroon,
  mintHoldingMacaroon,
  revokeHoldingMacaroon,
  verifyHoldingMacaroon,
} from '../../Support/security/macaroon-delegation'
import { evaluateSeasonalCrewCompliance } from '../../Support/security/seasonal-crew-compliance'
import { getLatestHoldingSignedTreeHead, issueHoldingSignedTreeHead } from '../../Support/security/sth-sequence'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

/** A token is minted for the person and the limits that were named; a limit that is not a text is refused, not skipped. */
const macaroonFields = {
  subject: need.string({ maxLength: 32 }),
  caveats: need.array(need.string({ maxLength: 200 }), { minItems: 1, maxItems: 30 }),
}

const chaosDrillFields = {
  scenario: need.oneOf(CHAOS_DRILL_SCENARIOS),
  optInConfirmed: need.boolean(),
  // Each is what one scenario falls back on. Left out, that scenario is reported as not assessed.
  hasSecondaryImu: maybe.boolean(),
  hasHeartbeatDeadMan: maybe.boolean(),
  hasLocalFailSafeCache: maybe.boolean(),
  upsRuntimeMinutes: maybe.number({ min: 0, max: 100_000 }),
}

export const NozzleCalibrationAction = defineAssessment({
  name: 'NozzleCalibrationAction',
  description: 'Check boom sprayer nozzle flow against JKI +/-10% wear tolerance and swath CV% <= 10%',
  path: '/api/fleet/nozzle-calibration',
  limit: 'fleet-nozzle-calibration',
  fields: {
    sprayerId: maybe.string(),
    isoNozzleSize: maybe.string(),
    nominalFlowAt3BarLMin: need.number({ min: 0.01, max: 100 }),
    operatingPressureBar: need.number({ min: 0.1, max: 100 }),
    measuredNozzleFlowsLMin: need.array(need.number({ min: 0, max: 100 }), { minItems: 2, maxItems: MAX_NOZZLES }),
  },
  evaluate: input => evaluateNozzleCalibration({ ...input, sprayerId: input.sprayerId ?? '', isoNozzleSize: input.isoNozzleSize ?? '' }),
})

export const FenceEnergizerAction = defineAssessment({
  name: 'FenceEnergizerAction',
  description: 'Audit electric fence loop voltage (>= 4000 V Wolfschutz), earthing loss (<= 300 V), leakage mA, and Joules',
  path: '/api/security/fence-energizer',
  limit: 'security-fence-energizer',
  fields: {
    paddockName: maybe.string(),
    fenceVoltageV: need.number({ min: 0, max: 100_000 }),
    earthRodVoltageV: need.number({ min: 0, max: 100_000 }),
    leakageCurrentMa: need.number({ min: 0, max: 100_000 }),
    outputEnergyJoules: need.number({ min: 0, max: 1000 }),
    fenceLengthKm: need.number({ min: 0.01, max: 10_000 }),
    // Held to the wolf-protection voltage unless told it is not needed.
    wolfProtectionRequired: maybe.boolean(),
  },
  evaluate: input => evaluateFenceEnergizer({ ...input, paddockName: input.paddockName ?? '' }),
})

export const BarnFireLightningAction = defineAssessment({
  name: 'BarnFireLightningAction',
  description: 'Monitor hay-barn spontaneous-combustion core probe (>= 70 C) and DIN EN 62305 lightning/PV SPD surge compliance',
  path: '/api/security/barn-fire',
  limit: 'security-barn-fire',
  fields: {
    barnName: maybe.string(),
    baleCoreTempC: need.number({ min: -50, max: 1000 }),
    baleMoisturePct: need.number({ min: 0, max: 100 }),
    hasPvArray: need.boolean(),
    // Counts as missing until confirmed.
    pvSpdType12Installed: maybe.boolean(),
    daysSinceLightningInspection: need.integer({ min: 0, max: 100_000 }),
    lightningClass: need.oneOf(['LPS-I', 'LPS-II', 'LPS-III']),
  },
  refusalNote: 'The stack is not assessed: do not move or open bales until its core temperature has been measured.',
  evaluate: input => evaluateBarnFireAndLightning({ ...input, barnName: input.barnName ?? '' }),
})

export const SeasonalCrewAction = defineAssessment({
  name: 'SeasonalCrewAction',
  description: 'Audit seasonal harvest crew effective hourly pay (MiLoG), SvEV housing deduction cap, and ArbStV bunkroom standards',
  path: '/api/security/seasonal-crew',
  limit: 'security-seasonal-crew',
  fields: {
    crewLabel: maybe.string(),
    workerCount: need.integer({ min: 1, max: 100_000 }),
    hoursWorkedPerWorker: need.number({ min: 0.1, max: 744 }),
    grossPayPerWorkerEur: need.number({ min: 0, max: 1_000_000 }),
    monthlyHousingDeductionEur: need.number({ min: 0, max: 100_000 }),
    bunkroomTotalSqm: need.number({ min: 0, max: 1_000_000 }),
    toiletCount: need.integer({ min: 0, max: 10_000 }),
    // Held to the lower cap for shared rooms unless told each worker has their own.
    sharedBunkroom: maybe.boolean(),
    // Both can only make the check stricter than the statutory figures.
    statutoryMinWageEur: maybe.number({ min: 0, max: 1000 }),
    maxMonthlyHousingDeductionEur: maybe.number({ min: 0.01, max: 100_000 }),
  },
  evaluate: input => evaluateSeasonalCrewCompliance({ ...input, crewLabel: input.crewLabel ?? '' }),
})

export const MacaroonCapabilityAction = new Action({
  name: 'MacaroonCapabilityAction',
  description: 'Mint, offline-attenuate, verify, or revoke HMAC-chained holding contractor capability macaroons',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-macaroon', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'mint').trim()
    const actor = formatActorLabel(scoped.actor)

    try {
      if (op === 'attenuate') {
        if (!body.token || typeof body.caveat !== 'string' || !body.caveat.trim()) {
          return Response.json({ ok: false, error: 'Attenuation requires both "token" and non-empty "caveat".' }, { status: 422, headers: scoped.headers })
        }
        const tokenObj = body.token as HoldingMacaroon
        if (Number(tokenObj.farmId) !== scoped.farmId) {
          return Response.json({ ok: false, error: 'Cannot attenuate a macaroon belonging to another holding.' }, { status: 403, headers: scoped.headers })
        }
        const attenuated = attenuateHoldingMacaroon(tokenObj, body.caveat)
        return Response.json({ ok: true, data: attenuated }, { headers: scoped.headers })
      }

      if (op === 'verify') {
        if (!body.token) {
          return Response.json({ ok: false, error: 'Verification requires a "token" object.' }, { status: 422, headers: scoped.headers })
        }
        const result = verifyHoldingMacaroon(body.token as HoldingMacaroon, {
          farmId: scoped.farmId,
          parcel: body.parcel !== undefined ? String(body.parcel) : undefined,
          action: body.action !== undefined ? String(body.action) : undefined,
        })
        return Response.json({ ok: true, data: result }, { headers: scoped.headers })
      }

      if (op === 'revoke') {
        const identifier = String(body.identifier ?? '').trim()
        if (!identifier) {
          return Response.json({ ok: false, error: 'Revocation requires a macaroon "identifier".' }, { status: 422, headers: scoped.headers })
        }
        revokeHoldingMacaroon(scoped.farmId, identifier, actor)
        return Response.json({ ok: true, data: { revoked: true, identifier } }, { headers: scoped.headers })
      }

      if (op !== 'mint') {
        return Response.json({ ok: false, error: 'Unsupported macaroon operation; expected mint, attenuate, verify, or revoke.' }, { status: 422, headers: scoped.headers })
      }

      const parsed = parseAssessmentInput(macaroonFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      const { subject, caveats } = parsed.input
      const hasActionCaveat = caveats.some(c => /^action=[a-z0-9:_-]{1,64}$/i.test(c))
      if (!hasActionCaveat) {
        return Response.json(
          { ok: false, error: 'Minting a macaroon requires at least one explicit action=<scope> caveat.' },
          { status: 422, headers: scoped.headers },
        )
      }
      const minted = mintHoldingMacaroon({
        farmId: scoped.farmId,
        subject,
        caveats,
        actor,
      })
      return Response.json({ ok: true, data: minted }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return Response.json({ ok: false, error: err instanceof Error ? err.message : 'Invalid macaroon request.' }, { status: 422, headers: scoped.headers })
    }
  },
})

export const SignedTreeHeadAction = new Action({
  name: 'SignedTreeHeadAction',
  description: 'Read the latest Ed25519 Signed Tree Head checkpoint over the holding audit Merkle root (read-only)',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-sth', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const latest = getLatestHoldingSignedTreeHead(scoped.farmId)
    return Response.json({
      ok: true,
      data: {
        sth: latest,
        issued: latest !== null,
      },
    }, { headers: scoped.headers })
  },
})

export const IssueSignedTreeHeadAction = new Action({
  name: 'IssueSignedTreeHeadAction',
  description: 'Issue and verify a new Ed25519 Signed Tree Head checkpoint over the holding audit Merkle root',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-sth-issue', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const data = issueHoldingSignedTreeHead(scoped.farmId)
    return Response.json({ ok: true, data }, { status: 201, headers: scoped.headers })
  },
})

export const ChaosDrillAction = new Action({
  name: 'ChaosDrillAction',
  description: 'Execute an opt-in deterministic cyber-physical chaos readiness drill (GNSS spoof, C2 latency, weather 503, UPS brownout)',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-chaos-drill', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const parsed = parseAssessmentInput(chaosDrillFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const data = runCyberPhysicalChaosDrill({ ...parsed.input, farmId: scoped.farmId, actor: formatActorLabel(scoped.actor) })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export default NozzleCalibrationAction
