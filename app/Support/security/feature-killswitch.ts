import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * Per-Holding Autonomous Feature Kill-Switch & Production Security Posture Guard.
 *
 * Allows disabling risky autonomous subsystems (e.g. autonomous_herding,
 * night_deterrence, automated_spray_dispatch) globally or per holding immediately
 * in SQLite without redeploying, and checks production boot configuration posture.
 */

export interface HoldingFeaturePolicy {
  featureKey: string
  globalKillSwitch: boolean
  holdingOverrides: Record<string, boolean>
  updatedAt: string
}

const NS = 'holding_feature_killswitch'

export function setHoldingFeaturePolicy(
  featureKey: string,
  update: { globalKillSwitch?: boolean, holdingId?: number, enabled?: boolean },
): HoldingFeaturePolicy {
  const key = featureKey.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 64)
  const prev = opsKvGet<HoldingFeaturePolicy>(NS, key) ?? {
    featureKey: key,
    globalKillSwitch: false,
    holdingOverrides: {},
    updatedAt: new Date().toISOString(),
  }

  const nextOverrides = { ...prev.holdingOverrides }
  if (update.holdingId !== undefined && update.enabled !== undefined)
    nextOverrides[String(update.holdingId)] = update.enabled

  const next: HoldingFeaturePolicy = {
    featureKey: key,
    globalKillSwitch: update.globalKillSwitch ?? prev.globalKillSwitch,
    holdingOverrides: nextOverrides,
    updatedAt: new Date().toISOString(),
  }
  opsKvSet(NS, key, next, null)
  return next
}

export function isHoldingFeatureEnabled(featureKey: string, holdingId: number, defaultEnabled = true): { enabled: boolean, reason: string } {
  const key = featureKey.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 64)
  const policy = opsKvGet<HoldingFeaturePolicy>(NS, key)
  if (!policy)
    return { enabled: defaultEnabled, reason: 'default' }
  if (policy.globalKillSwitch)
    return { enabled: false, reason: 'global_kill_switch' }
  const hKey = String(holdingId)
  if (hKey in policy.holdingOverrides)
    return { enabled: Boolean(policy.holdingOverrides[hKey]), reason: 'holding_override' }
  return { enabled: defaultEnabled, reason: 'policy_default' }
}

export function listHoldingFeaturePolicies(): HoldingFeaturePolicy[] {
  return opsKvList<HoldingFeaturePolicy>(NS).map(item => item.value)
}

export function evaluateOpenFarmProdPosture(envObj: Record<string, string | undefined> = process.env): {
  passed: boolean
  findings: Array<{ severity: 'warning' | 'critical', code: string, message: string }>
} {
  const prod = envObj.APP_ENV === 'production' || envObj.NODE_ENV === 'production'
  const findings: Array<{ severity: 'warning' | 'critical', code: string, message: string }> = []
  if (prod && String(envObj.APP_DEBUG ?? '').toLowerCase() === 'true')
    findings.push({ severity: 'critical', code: 'debug_enabled_in_prod', message: 'APP_DEBUG=true in production.' })
  if (prod && (envObj.APP_KEY ?? '').trim().length < 32)
    findings.push({ severity: 'warning', code: 'short_app_key', message: 'APP_KEY is shorter than 32 chars in production.' })
  return {
    passed: findings.every(f => f.severity !== 'critical'),
    findings,
  }
}
