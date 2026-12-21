import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { evaluateObstacleClearance } from '../../Support/fleet/obstacle-clearance'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { evaluateFeedRationAndMethane } from '../../Support/herding/feed-ration'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import {
  HOLDING_FEATURE_KEYS,
  isHoldingFeatureEnabled,
  isHoldingFeatureKey,
  listHoldingFeaturePoliciesForFarm,
  setHoldingFeaturePolicy,
} from '../../Support/security/feature-killswitch'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const FeedRationAction = new Action({
  name: 'FeedRationAction',
  description: 'Evaluate dairy/beef TMR balance, SARA acidosis risk, and enteric CH4 intensity',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-feed-ration', 60).per('minute')
    const body = getBody(request)
    const data = evaluateFeedRationAndMethane({
      herdName: String(body.herdName ?? 'High-Yield Dairy'),
      cowCount: Number(body.cowCount ?? 80),
      dailyMilkYieldKgEcmPerCow: Number(body.dailyMilkYieldKgEcmPerCow ?? 34),
      dryMatterIntakeKgPerCow: Number(body.dryMatterIntakeKgPerCow ?? 22.5),
      rationNelMjPerKgDm: Number(body.rationNelMjPerKgDm ?? 6.9),
      rationCrudeProteinPct: Number(body.rationCrudeProteinPct ?? 16.2),
      rationNdfPct: Number(body.rationNdfPct ?? 31),
      methaneInhibitor3NopUsed: Boolean(body.methaneInhibitor3NopUsed),
    })
    return Response.json({ ok: true, data })
  },
})

export const ObstacleClearanceAction = new Action({
  name: 'ObstacleClearanceAction',
  description: 'Verify VDE 0105 overhead power-line electrical clearance and headland boom turning safety',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-obstacle-clearance', 60).per('minute')
    const body = getBody(request)
    const data = evaluateObstacleClearance({
      assetKind: (body.assetKind ?? 'sprayer_boom') as 'sprayer_boom' | 'drone_sprayer' | 'combine_auger',
      operatingHeightM: Number(body.operatingHeightM ?? 4.2),
      boomOrSpanWidthM: Number(body.boomOrSpanWidthM ?? 24),
      lineVoltageKv: (Number(body.lineVoltageKv ?? 20) as 0 | 20 | 110 | 220 | 380),
      lineHeightM: Number(body.lineHeightM ?? 9.5),
      horizontalDistanceToLineM: Number(body.horizontalDistanceToLineM ?? 6),
      headlandWidthM: body.headlandWidthM !== undefined ? Number(body.headlandWidthM) : 14,
    })
    return Response.json({ ok: true, data })
  },
})

export const FeatureKillSwitchListAction = new Action({
  name: 'FeatureKillSwitchListAction',
  description: 'List active holding feature gates and emergency autonomous kill-switches',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-killswitch-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const { farmId } = scoped
    const featureKey = String(request.get('feature') ?? '').trim()
    if (featureKey) {
      if (!isHoldingFeatureKey(featureKey))
        return openFarmProblemResponse({ status: 404, code: 'unknown_feature_key', title: 'Unknown feature', detail: `Known features: ${HOLDING_FEATURE_KEYS.join(', ')}.` })
      return Response.json({ ok: true, data: isHoldingFeatureEnabled(featureKey, farmId) }, { headers: scoped.headers })
    }
    return Response.json({ ok: true, data: { farmId, policies: listHoldingFeaturePoliciesForFarm(farmId) } }, { headers: scoped.headers })
  },
})

export const FeatureKillSwitchUpdateAction = new Action({
  name: 'FeatureKillSwitchUpdateAction',
  description: 'Toggle a per-holding or global emergency kill-switch for an autonomous workflow',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-killswitch-update', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const featureKey = String(body.featureKey ?? request.get('feature_key') ?? '').trim()
    if (!isHoldingFeatureKey(featureKey)) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/security?farm=${scoped.farmId}&e=killswitch`, request)
      return openFarmProblemResponse({ status: 422, code: 'unknown_feature_key', title: 'Unknown featureKey', detail: `Provide one of: ${HOLDING_FEATURE_KEYS.join(', ')}.` })
    }

    const { actor, farmId } = scoped
    if (body.globalKillSwitch !== undefined) {
      const isAdmin = actor.userId > 0
        ? await gates['access-admin']({ id: actor.userId, email: actor.email ?? '' } as never)
        : false
      if (!isAdmin) {
        return openFarmProblemResponse({
          status: 403,
          code: 'global_kill_switch_admin_only',
          title: 'Administrator role required',
          detail: 'Only platform administrators may toggle a global kill-switch.',
        })
      }
    }

    const rawEnabled = body.enabled !== undefined ? body.enabled : request.get('enabled')
    const parsedEnabled = rawEnabled === undefined || rawEnabled === ''
      ? undefined
      : (rawEnabled === true || rawEnabled === 'true' || rawEnabled === '1')

    const policy = setHoldingFeaturePolicy(featureKey, {
      globalKillSwitch: body.globalKillSwitch !== undefined ? Boolean(body.globalKillSwitch) : undefined,
      holdingId: parsedEnabled !== undefined ? farmId : undefined,
      enabled: parsedEnabled,
    })
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'security.feature_killswitch_updated',
      target: policy.featureKey,
      outcome: policy.globalKillSwitch || parsedEnabled === false ? 'warn' : 'allow',
      metadata: { globalKillSwitch: policy.globalKillSwitch, enabled: parsedEnabled },
    })
    if (wantsHtml(request))
      return seeOther(`/dashboard/security?farm=${farmId}&ok=killswitch`, request)
    const state = isHoldingFeatureEnabled(policy.featureKey, farmId)
    const scopedView = {
      featureKey: policy.featureKey,
      globalKillSwitch: policy.globalKillSwitch,
      enabled: state.enabled,
      updatedAt: policy.updatedAt,
    }
    return Response.json({ ok: true, data: scopedView }, { headers: scoped.headers })
  },
})

export default FeedRationAction
