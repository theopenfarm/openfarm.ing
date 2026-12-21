import { opsKvGet, opsKvSet, opsKvTransaction } from '../sqlite-kv'

/**
 * Per-holding kill-switches for the autonomous workflows that check one, and
 * the production security posture guard.
 *
 * The set of switches is fixed in code: each key here is checked by the
 * workflow it names, so a switch the console offers always does something,
 * and nobody can create keys that other holdings would then see.
 */
export const HOLDING_FEATURES = {
  /** The herd-move planner and the move gate (`herding/moves.ts`, `Jobs/PlanHerdMoves.ts`). */
  autonomousHerding: 'autonomous_herding',
  /** Scheduled capability flights (`Jobs/ScheduleCapabilityFlights.ts`). */
  automatedFlightDispatch: 'automated_flight_dispatch',
  /**
   * Active deterrence cues at the perimeter (`security/incidents.ts`). The key
   * keeps its first name so overrides already stored still apply.
   */
  activeDeterrence: 'night_deterrence',
} as const

export type HoldingFeatureKey = typeof HOLDING_FEATURES[keyof typeof HOLDING_FEATURES]
export const HOLDING_FEATURE_KEYS: readonly HoldingFeatureKey[] = Object.values(HOLDING_FEATURES)

export function isHoldingFeatureKey(value: string): value is HoldingFeatureKey {
  return (HOLDING_FEATURE_KEYS as readonly string[]).includes(value)
}

/** The deployment-wide state of one feature. Per-holding overrides live in their own rows. */
export interface HoldingFeaturePolicy {
  featureKey: HoldingFeatureKey
  globalKillSwitch: boolean
  updatedAt: string
}

const NS = 'holding_feature_killswitch'
const NS_OVERRIDE = 'holding_feature_killswitch_override'

function overrideKey(featureKey: string, holdingId: number): string {
  return `${featureKey}:${holdingId}`
}

interface StoredPolicy {
  featureKey: string
  globalKillSwitch: boolean
  /** Written by earlier versions; read so their overrides still apply. */
  holdingOverrides?: Record<string, boolean>
  updatedAt: string
}

/**
 * Set a feature's global switch, or one holding's override. Refuses a key
 * that is not in HOLDING_FEATURES.
 */
export function setHoldingFeaturePolicy(
  featureKey: HoldingFeatureKey,
  update: { globalKillSwitch?: boolean, holdingId?: number, enabled?: boolean },
): HoldingFeaturePolicy & { enabledForHolding?: boolean } {
  if (!isHoldingFeatureKey(featureKey))
    throw new RangeError(`Unknown holding feature: ${featureKey}`)
  return opsKvTransaction(() => {
    const nowIso = new Date().toISOString()
    const prev = opsKvGet<StoredPolicy>(NS, featureKey, Date.now(), true)
    if (update.holdingId !== undefined && update.enabled !== undefined)
      opsKvSet(NS_OVERRIDE, overrideKey(featureKey, update.holdingId), { enabled: Boolean(update.enabled), updatedAt: nowIso }, null)

    const globalKillSwitch = update.globalKillSwitch ?? prev?.globalKillSwitch ?? false
    if (update.globalKillSwitch !== undefined || prev)
      opsKvSet(NS, featureKey, { ...prev, featureKey, globalKillSwitch, updatedAt: nowIso } satisfies StoredPolicy, null)
    return {
      featureKey,
      globalKillSwitch,
      updatedAt: nowIso,
      ...(update.holdingId !== undefined && update.enabled !== undefined ? { enabledForHolding: Boolean(update.enabled) } : {}),
    }
  })
}

export function isHoldingFeatureEnabled(featureKey: HoldingFeatureKey, holdingId: number, defaultEnabled = true): { enabled: boolean, reason: string } {
  let policy: StoredPolicy | null
  let sharded: { enabled: boolean } | null = null
  try {
    policy = opsKvGet<StoredPolicy>(NS, featureKey, Date.now(), true)
    if (policy && (policy.featureKey !== featureKey || typeof policy.globalKillSwitch !== 'boolean'
      || (policy.holdingOverrides !== undefined && (typeof policy.holdingOverrides !== 'object' || Object.values(policy.holdingOverrides).some(value => typeof value !== 'boolean')))))
      throw new Error('Invalid feature policy.')
    sharded = opsKvGet<{ enabled: boolean }>(NS_OVERRIDE, overrideKey(featureKey, holdingId), Date.now(), true)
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
  const legacy = policy?.holdingOverrides?.[String(holdingId)]
  if (typeof legacy === 'boolean')
    return { enabled: legacy, reason: 'holding_override' }
  return { enabled: defaultEnabled, reason: policy ? 'policy_default' : 'default' }
}

export interface ScopedHoldingFeaturePolicy {
  featureKey: HoldingFeatureKey
  globalKillSwitch: boolean
  enabled: boolean
  reason: string
}

/** Every switch in HOLDING_FEATURES as it stands for one holding, and nothing about any other holding. */
export function listHoldingFeaturePoliciesForFarm(farmId: number): ScopedHoldingFeaturePolicy[] {
  return HOLDING_FEATURE_KEYS.map((featureKey) => {
    const state = isHoldingFeatureEnabled(featureKey, farmId)
    return { featureKey, globalKillSwitch: state.reason === 'global_kill_switch', enabled: state.enabled, reason: state.reason }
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
  const backupDestination = (envObj.DB_BACKUP_DESTINATION ?? '').trim()
  if (prod && !backupDestination)
    findings.push({ severity: 'warning', code: 'no_offsite_backup', message: 'DB_BACKUP_DESTINATION is unset; nightly database dumps stay on the same disk as the database.' })
  if (prod && backupDestination && !(envObj.DB_BACKUP_KEY ?? '').trim())
    findings.push({ severity: 'critical', code: 'missing_backup_key', message: 'DB_BACKUP_DESTINATION is set without DB_BACKUP_KEY; offsite dumps must be encrypted, so every nightly backup would fail.' })
  if (prod && !(envObj.OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM ?? '').trim())
    findings.push({ severity: 'warning', code: 'missing_isoxml_signing_key', message: 'OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM is unset; signed ISOXML prescriptions will fail closed.' })
  return {
    passed: findings.every(f => f.severity !== 'critical'),
    findings,
  }
}
