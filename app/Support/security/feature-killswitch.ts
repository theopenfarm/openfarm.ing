import type { PemKind } from './pem-env'
import { opsKvGet, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { pemEnvState } from './pem-env'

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
   * Active deterrence cues at the perimeter (`security/incident-ingest.ts`). The key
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

/** Why a switch stands as it does; the console labels each (`enums.killSwitchReason`). */
export type HoldingFeatureStateReason = 'policy_unavailable' | 'global_kill_switch' | 'holding_override' | 'policy_default' | 'default'

export function isHoldingFeatureEnabled(featureKey: HoldingFeatureKey, holdingId: number, defaultEnabled = true): { enabled: boolean, reason: HoldingFeatureStateReason } {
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
  reason: HoldingFeatureStateReason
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
  // Each key is read exactly as the code that uses it reads it (pem-env.ts),
  // so a key that is set but would not parse is caught here, not by the
  // first farmer who needs it. Invalid counts the same as missing.
  const keys: Array<{ name: string, kind: PemKind, severity: 'warning' | 'critical', code: string, effect: string }> = [
    { name: 'OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM', kind: 'public', severity: 'critical', code: 'firmware_pubkey', effect: 'edge firmware cannot be verified' },
    { name: 'OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM', kind: 'private', severity: 'critical', code: 'audit_signing_key', effect: 'audit bundles cannot be signed' },
    { name: 'OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM', kind: 'private', severity: 'critical', code: 'entitlement_signing_key', effect: 'edge entitlements cannot be signed' },
    { name: 'OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM', kind: 'private', severity: 'warning', code: 'isoxml_signing_key', effect: 'signed ISOXML prescriptions fail closed' },
    { name: 'OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM', kind: 'private', severity: 'warning', code: 'island_signing_key', effect: 'Island Mode snapshots answer 503' },
    { name: 'SLSA_SIGNING_PRIVATE_KEY_PEM', kind: 'private', severity: 'warning', code: 'slsa_signing_key', effect: 'platform SLSA attestations are refused' },
  ]
  for (const key of keys) {
    if (!prod)
      break
    const state = pemEnvState(key.name, key.kind, envObj)
    if (state === 'unset')
      findings.push({ severity: key.severity, code: `missing_${key.code}`, message: `${key.name} is unset in production; ${key.effect}.` })
    else if (state === 'invalid')
      findings.push({ severity: key.severity, code: `invalid_${key.code}`, message: `${key.name} is set but is not a usable ${key.kind === 'private' ? 'Ed25519 private key' : 'public key'}; ${key.effect}.` })
  }
  const backupDestination = (envObj.DB_BACKUP_DESTINATION ?? '').trim()
  if (prod && !backupDestination)
    findings.push({ severity: 'warning', code: 'no_offsite_backup', message: 'DB_BACKUP_DESTINATION is unset; every backup is on the same disk as the database, so losing the server loses both. Steps: docs/guide/operations.md, Offsite backups.' })
  if (prod && backupDestination && !(envObj.DB_BACKUP_KEY ?? '').trim())
    findings.push({ severity: 'critical', code: 'missing_backup_key', message: 'DB_BACKUP_DESTINATION is set without DB_BACKUP_KEY; offsite dumps must be encrypted, so every nightly backup would fail.' })
  if (prod && !(envObj.OPS_ALERT_EMAIL ?? '').trim())
    findings.push({ severity: 'warning', code: 'default_alert_recipient', message: 'OPS_ALERT_EMAIL is unset; failed backups and restore tests are reported to hello@openfarm.ing only.' })
  if (prod && !(envObj.SECURITY_EDGE_WEBHOOK_SECRET ?? '').trim())
    findings.push({ severity: 'warning', code: 'no_edge_webhook_secret', message: 'SECURITY_EDGE_WEBHOOK_SECRET is unset; signed requests from sensors and gateways are refused.' })
  if (prod && !(envObj.METRICS_SCRAPE_TOKEN ?? '').trim())
    findings.push({ severity: 'warning', code: 'no_metrics_token', message: 'METRICS_SCRAPE_TOKEN is unset; GET /api/health/metrics answers a monitoring system 401.' })
  if (prod && !(envObj.HOLDING_MTLS_CA_CERT_PEM ?? '').trim())
    findings.push({ severity: 'warning', code: 'no_mtls_ca', message: 'HOLDING_MTLS_CA_CERT_PEM is unset; client certificates of edge devices cannot be checked.' })
  return {
    passed: findings.every(f => f.severity !== 'critical'),
    findings,
  }
}
