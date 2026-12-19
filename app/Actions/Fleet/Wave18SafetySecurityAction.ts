import type { ChaosDrillScenario } from '../../Support/security/chaos-drill'
import type { HoldingMacaroon } from '../../Support/security/macaroon-delegation'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateNozzleCalibration } from '../../Support/fleet/nozzle-calibration'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateBarnFireAndLightning } from '../../Support/security/barn-fire-lightning'
import { runCyberPhysicalChaosDrill } from '../../Support/security/chaos-drill'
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

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const NozzleCalibrationAction = new Action({
  name: 'NozzleCalibrationAction',
  description: 'Check boom sprayer nozzle flow against JKI +/-10% wear tolerance and swath CV% <= 10%',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-nozzle-calibration', 60).per('minute')
    const body = getBody(request)
    const flows = Array.isArray(body.measuredNozzleFlowsLMin)
      ? body.measuredNozzleFlowsLMin.slice(0, 256).map((v: unknown) => Number(v))
      : [1.18, 1.21, 1.19, 1.22, 1.2]
    const data = evaluateNozzleCalibration({
      sprayerId: String(body.sprayerId ?? 'SPRAYER-24M-01'),
      isoNozzleSize: String(body.isoNozzleSize ?? 'ISO-03-Blue'),
      nominalFlowAt3BarLMin: Number(body.nominalFlowAt3BarLMin ?? 1.2),
      operatingPressureBar: Number(body.operatingPressureBar ?? 3.0),
      measuredNozzleFlowsLMin: flows,
    })
    return Response.json({ ok: true, data })
  },
})

export const FenceEnergizerAction = new Action({
  name: 'FenceEnergizerAction',
  description: 'Audit electric fence loop voltage (>= 4000 V Wolfschutz), earthing loss (<= 300 V), leakage mA, and Joules',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-fence-energizer', 60).per('minute')
    const body = getBody(request)
    const data = evaluateFenceEnergizer({
      paddockName: String(body.paddockName ?? 'Sheep-Pasture-East'),
      fenceVoltageV: Number(body.fenceVoltageV ?? 5200),
      earthRodVoltageV: Number(body.earthRodVoltageV ?? 140),
      leakageCurrentMa: Number(body.leakageCurrentMa ?? 12),
      outputEnergyJoules: Number(body.outputEnergyJoules ?? 4.5),
      fenceLengthKm: Number(body.fenceLengthKm ?? 3.2),
      wolfProtectionRequired: body.wolfProtectionRequired !== undefined ? Boolean(body.wolfProtectionRequired) : true,
    })
    return Response.json({ ok: true, data })
  },
})

export const BarnFireLightningAction = new Action({
  name: 'BarnFireLightningAction',
  description: 'Monitor hay-barn spontaneous-combustion core probe (>= 70 C) and DIN EN 62305 lightning/PV SPD surge compliance',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-barn-fire', 60).per('minute')
    const body = getBody(request)
    const data = evaluateBarnFireAndLightning({
      barnName: String(body.barnName ?? 'South-Hay-Barn'),
      baleCoreTempC: Number(body.baleCoreTempC ?? 38),
      baleMoisturePct: Number(body.baleMoisturePct ?? 15.5),
      hasPvArray: body.hasPvArray === true,
      pvSpdType12Installed: body.pvSpdType12Installed === true,
      daysSinceLightningInspection: Number(body.daysSinceLightningInspection ?? 420),
      lightningClass: (body.lightningClass ?? 'LPS-III') as 'LPS-I' | 'LPS-II' | 'LPS-III',
    })
    return Response.json({ ok: true, data })
  },
})

export const SeasonalCrewAction = new Action({
  name: 'SeasonalCrewAction',
  description: 'Audit seasonal harvest crew effective hourly pay (MiLoG), SvEV housing deduction cap, and ArbStV bunkroom standards',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-seasonal-crew', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSeasonalCrewCompliance({
      crewLabel: String(body.crewLabel ?? 'Asparagus-Crew-A'),
      workerCount: Number(body.workerCount ?? 12),
      hoursWorkedPerWorker: Number(body.hoursWorkedPerWorker ?? 160),
      grossPayPerWorkerEur: Number(body.grossPayPerWorkerEur ?? 2350),
      monthlyHousingDeductionEur: Number(body.monthlyHousingDeductionEur ?? 110),
      bunkroomTotalSqm: Number(body.bunkroomTotalSqm ?? 84),
      toiletCount: Number(body.toiletCount ?? 2),
      sharedBunkroom: body.sharedBunkroom !== undefined ? Boolean(body.sharedBunkroom) : true,
      statutoryMinWageEur: body.statutoryMinWageEur !== undefined ? Number(body.statutoryMinWageEur) : undefined,
      maxMonthlyHousingDeductionEur: body.maxMonthlyHousingDeductionEur !== undefined ? Number(body.maxMonthlyHousingDeductionEur) : undefined,
    })
    return Response.json({ ok: true, data })
  },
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

    const body = getBody(request)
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

      const caveats = Array.isArray(body.caveats)
        ? body.caveats.slice(0, 30).map(c => String(c).trim()).filter(Boolean)
        : ['action=read']
      const hasActionCaveat = caveats.some(c => /^action=[a-z0-9:_-]{1,64}$/i.test(c))
      if (!hasActionCaveat) {
        return Response.json(
          { ok: false, error: 'Minting a macaroon requires at least one explicit action=<scope> caveat.' },
          { status: 422, headers: scoped.headers },
        )
      }
      const minted = mintHoldingMacaroon({
        farmId: scoped.farmId,
        subject: String(body.subject ?? 'contractor-1'),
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

    const body = getBody(request)
    const data = runCyberPhysicalChaosDrill({
      farmId: scoped.farmId,
      scenario: (body.scenario ?? 'gnss_spoof_spike') as ChaosDrillScenario,
      optInConfirmed: Boolean(body.optInConfirmed),
      actor: formatActorLabel(scoped.actor),
      hasSecondaryImu: body.hasSecondaryImu !== undefined ? Boolean(body.hasSecondaryImu) : true,
      hasLocalFailSafeCache: body.hasLocalFailSafeCache !== undefined ? Boolean(body.hasLocalFailSafeCache) : true,
      upsRuntimeMinutes: body.upsRuntimeMinutes !== undefined ? Number(body.upsRuntimeMinutes) : 45,
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export default NozzleCalibrationAction
