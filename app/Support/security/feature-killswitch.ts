import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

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
const NS_OVERRIDE = 'holding_feature_killswitch_override'

function overrideKey(featureKey: string, holdingId: number): string {
  return `${featureKey}:${holdingId}`
}

export function setHoldingFeaturePolicy(
  featureKey: string,
  update: { globalKillSwitch?: boolean, holdingId?: number, enabled?: boolean },
): HoldingFeaturePolicy {
  const key = featureKey.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 64)
  return opsKvTransaction(() => {
    const nowIso = new Date().toISOString()
    const prev = opsKvGet<HoldingFeaturePolicy>(NS, key, Date.now(), true) ?? {
      featureKey: key,
      globalKillSwitch: false,
      holdingOverrides: {},
      updatedAt: nowIso,
    }

    const nextOverrides = { ...prev.holdingOverrides }
    if (update.holdingId !== undefined && update.enabled !== undefined) {
      nextOverrides[String(update.holdingId)] = update.enabled
      // Also persist in sharded per-holding key so concurrent holding updates cannot clobber each other.
      opsKvSet(NS_OVERRIDE, overrideKey(key, update.holdingId), { enabled: Boolean(update.enabled), updatedAt: nowIso }, null)
    }

    const next: HoldingFeaturePolicy = {
      featureKey: key,
      globalKillSwitch: update.globalKillSwitch ?? prev.globalKillSwitch,
      holdingOverrides: nextOverrides,
      updatedAt: nowIso,
    }
    opsKvSet(NS, key, next, null)
    return next
  })
}

export function isHoldingFeatureEnabled(featureKey: string, holdingId: number, defaultEnabled = true): { enabled: boolean, reason: string } {
  const key = featureKey.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 64)
  let policy: HoldingFeaturePolicy | null
  let sharded: { enabled: boolean } | null = null
  try {
    policy = opsKvGet<HoldingFeaturePolicy>(NS, key, Date.now(), true)
    if (policy && (policy.featureKey !== key || typeof policy.globalKillSwitch !== 'boolean'
      || !policy.holdingOverrides || Object.values(policy.holdingOverrides).some(value => typeof value !== 'boolean')))
      throw new Error('Invalid feature policy.')
    sharded = opsKvGet<{ enabled: boolean }>(NS_OVERRIDE, overrideKey(key, holdingId), Date.now(), true)
    if (sharded && typeof sharded.enabled !== 'boolean')
      throw new Error('Invalid sharded feature override.')
  }
  catch {
    return { enabled: false, reason: 'policy_unavailable' }
  }
  if (policy?.globalKillSwitch)
    return { enabled: false, reason: 'global_kill_switch' }
  if (sharded !== null)
    return { enabled: Boolean(sharded.enabled), reason: 'holding_override' }
  if (!policy)
    return { enabled: defaultEnabled, reason: 'default' }
  const hKey = String(holdingId)
  if (hKey in policy.holdingOverrides)
    return { enabled: Boolean(policy.holdingOverrides[hKey]), reason: 'holding_override' }
  return { enabled: defaultEnabled, reason: 'policy_default' }
}

export interface ScopedHoldingFeaturePolicy {
  featureKey: string
  globalKillSwitch: boolean
  enabled: boolean
  hasHoldingOverride: boolean
  updatedAt: string
}

export function listHoldingFeaturePolicies(): HoldingFeaturePolicy[] {
  return opsKvList<HoldingFeaturePolicy>(NS).map(item => item.value)
}

export function listHoldingFeaturePoliciesForFarm(farmId: number): ScopedHoldingFeaturePolicy[] {
  const hKey = String(farmId)
  return opsKvList<HoldingFeaturePolicy>(NS).map((item) => {
    const policy = item.value
    const sharded = opsKvGet<{ enabled: boolean }>(NS_OVERRIDE, overrideKey(policy.featureKey, farmId))
    const hasHoldingOverride = sharded !== null || hKey in policy.holdingOverrides
    const enabled = policy.globalKillSwitch
      ? false
      : sharded !== null
        ? Boolean(sharded.enabled)
        : hasHoldingOverride
          ? Boolean(policy.holdingOverrides[hKey])
          : true
    return {
      featureKey: policy.featureKey,
      globalKillSwitch: policy.globalKillSwitch,
      enabled,
      hasHoldingOverride,
      updatedAt: policy.updatedAt,
    }
  })
}

export function evaluateOpenFarmProdPosture(envObj: Record<string, string | undefined> = process.env): {
  passed: boolean
  findings: Array<{ severity: 'warning' | 'critical', code: string, message: string }>
} {
  const nodeEnv = String(envObj.NODE_ENV ?? '').trim().toLowerCase()
  const appEnv = String(envObj.APP_ENV ?? '').trim().toLowerCase()
  const prod = appEnv === 'production' || appEnv === 'prod' || nodeEnv === 'production' || nodeEnv === 'prod'
  const findings: Array<{ severity: 'warning' | 'critical', code: string, message: string }> = []
  const debugEnabled = String(envObj.DEBUG ?? '').toLowerCase() === 'true'
    || String(envObj.APP_DEBUG ?? '').toLowerCase() === 'true'
  if (prod && debugEnabled)
    findings.push({ severity: 'critical', code: 'debug_enabled_in_prod', message: 'DEBUG/APP_DEBUG=true in production.' })
  if (prod && (envObj.APP_KEY ?? '').trim().length < 32)
    findings.push({ severity: 'critical', code: 'short_app_key', message: 'APP_KEY is missing or shorter than 32 chars in production.' })
  if (prod && !(envObj.OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM ?? '').trim())
    findings.push({ severity: 'critical', code: 'missing_firmware_pubkey', message: 'OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM is missing in production.' })
  if (prod && !(envObj.OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM ?? '').trim())
    findings.push({ severity: 'critical', code: 'missing_audit_signing_key', message: 'OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM is missing in production.' })
  if (prod && !(envObj.OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM ?? '').trim())
    findings.push({ severity: 'critical', code: 'missing_entitlement_signing_key', message: 'OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM is missing in production.' })
  if (prod && !(envObj.OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM ?? '').trim())
    findings.push({ severity: 'warning', code: 'missing_isoxml_signing_key', message: 'OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM is unset; signed ISOXML prescriptions will fail closed.' })
  return {
    passed: findings.every(f => f.severity !== 'critical'),
    findings,
  }
}
