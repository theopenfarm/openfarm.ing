import { closeHoldingStreamsForApiKey } from '../realtime/stream-hub'
import { opsKvDeleteKeys, opsKvReplaceValue, opsKvRows, opsKvTransaction } from '../sqlite-kv'

/**
 * What account erasure does to each namespace of the operational KV store.
 *
 * Every namespace the app writes is listed, and a test fails when one is
 * missing, so a new store cannot hold a deleted holding's data unnoticed.
 *
 * - `key`: rows whose key names the holding, in the shape given, are deleted.
 * - `value`: an index row whose value names the holding is deleted.
 * - `retain`: statutory records. They stay, keyed by a holding id that no
 *   account owns any more, until the retention sweep purges them; the
 *   person's own address is replaced inside them.
 * - `rewrite`: a shared row with a per-holding entry inside; only that entry goes.
 * - `user`: keyed by the account, not the holding.
 * - `transient`: short-lived replay and rate state that cannot be traced to a
 *   holding (a hashed or token-derived key) and expires within minutes or,
 *   for a rescue link, an hour after the link does.
 * - `global`: not per holding.
 */
export type HoldingKvKeyShape = 'id' | 'farm:id' | 'id:' | 'farm:id:' | ':id'

export type HoldingKvPolicy
  = | { kind: 'key', shapes: readonly HoldingKvKeyShape[] }
    | { kind: 'value' }
    | { kind: 'retain', basis: string }
    | { kind: 'rewrite' }
    | { kind: 'user' }
    | { kind: 'transient', reason: string }
    | { kind: 'global' }

const byId = { kind: 'key', shapes: ['id'] } as const
const byFarmTag = { kind: 'key', shapes: ['farm:id'] } as const
const byIdPrefix = { kind: 'key', shapes: ['id:'] } as const
const byFarmTagPrefix = { kind: 'key', shapes: ['farm:id:'] } as const

export const HOLDING_KV_POLICY: Readonly<Record<string, HoldingKvPolicy>> = {
  'security:duress_pins': byId,
  'holding_audit_feed': byId,
  'holding_audit_checkpoint': byId,
  'holding_key_transparency': byId,
  'holding_consent_ledger': byId,
  'holding_commit_reveal': byId,
  'holding_jit_breakglass': byId,
  'holding_secret_leases': byId,
  'holding_secret_reveal': byIdPrefix,
  'holding_lone_worker_sessions': byId,
  'webhooks:subs': byId,
  'webhooks:receipts': byId,
  'webhooks:routing': byId,
  'api_keys:farm': byId,
  'team:grants': byId,
  'holding_sse_ring': byId,
  'holding_sse_seq': byId,
  'holding_attestation_policy': byFarmTag,
  'holding_receipt_keypair': byFarmTag,
  'holding_receipt_last_hash': byFarmTag,
  'holding_detached_jws_key': byFarmTag,
  'platform_slsa_keypair': byFarmTag,
  'holding_sth_keypair': byFarmTag,
  'holding_sth_latest': byFarmTag,
  'security_duress_pin_attempts': byFarmTag,
  'holding_tenant_quota': byIdPrefix,
  'security_emergency_passes': byIdPrefix,
  'wildlife:kitzrettung_sessions': byIdPrefix,
  'wildlife:kitzrettung_rescues': byIdPrefix,
  'holding_consent_latest': byIdPrefix,
  'water_abstraction_permits': byIdPrefix,
  'water_meter_events': byIdPrefix,
  'maschinenring_tickets': byIdPrefix,
  'fleet:blackbox-inspections': byIdPrefix,
  'holding_dpop_jti': byIdPrefix,
  'eu178_lot_chain': byIdPrefix,
  // Rows from before keys were scoped are keyed by a bare device id or token
  // hash and found through their value.
  'edge_enroll_dev': { kind: 'key', shapes: ['farm:id:'] },
  'holding_canary_tokens': { kind: 'key', shapes: ['farm:id:'] },
  'holding_macaroon_revoked': byFarmTagPrefix,
  'holding_telemetry_seq': byFarmTagPrefix,
  'holding_feature_killswitch_override': { kind: 'key', shapes: [':id'] },
  'digest:sent': { kind: 'key', shapes: [':id'] },
  'api_keys:prefix_idx': { kind: 'value' },
  'holding_canary_index': { kind: 'value' },
  'edge_enroll_boot': { kind: 'value' },
  // No writer remains: device ids are per holding now. Old rows still go with their holding.
  'edge_enroll_owner': { kind: 'value' },
  'edge_enroll_key_owner': { kind: 'value' },
  'api_key_quota_hits': { kind: 'value' },
  'team:email_index': { kind: 'rewrite' },
  'holding_feature_killswitch': { kind: 'rewrite' },
  'phi_rei_lockouts': { kind: 'retain', basis: 'plant protection pre-harvest and re-entry intervals (PflSchG sec. 11)' },
  'tamg_vet_withdrawals': { kind: 'retain', basis: 'veterinary medicine withdrawal periods (TAMG)' },
  'fleet:blackbox': { kind: 'retain', basis: 'flight logs of the drone operator (EU 2019/947)' },
  'holding_ai_act_ledger': { kind: 'retain', basis: 'automated decision log (EU AI Act Art. 12 and 26)' },
  'two_factor_enable_tries': { kind: 'transient', reason: 'no writer remains; rows expire after 15 minutes' },
  'two_factor_recovery_reveal': { kind: 'user' },
  'auth:2fa_attempts': { kind: 'transient', reason: 'keyed by a hashed sign-in challenge, gone after 10 minutes' },
  'auth:2fa_inflight': { kind: 'transient', reason: 'keyed by a hashed sign-in challenge, gone after 15 seconds' },
  'edge_hmac_replay': { kind: 'transient', reason: 'keyed by a hash of the signed request, gone after 10 minutes' },
  'wildlife:kitzrettung': { kind: 'transient', reason: 'no writer remains; rescue marks of signed links, gone an hour after the link expired' },
  'c2_replay_nonces': { kind: 'transient', reason: 'keyed by a command nonce, gone when the command expires' },
  'ops:idempotency': { kind: 'transient', reason: 'no writer remains; rows expire' },
  'holding_slo_counters': { kind: 'global' },
  'csp_violation_reports': { kind: 'global' },
  'regional:watch': { kind: 'global' },
  'ops:heartbeat': { kind: 'global' },
}

export interface HoldingKvErasure {
  /** Rows deleted, per namespace. */
  deleted: Record<string, number>
  /** Rows rewritten to drop a holding's entry or the person's address. */
  rewritten: Record<string, number>
  /** Statutory rows kept, per namespace. */
  retained: Record<string, number>
}

function keyMatches(key: string, shapes: readonly HoldingKvKeyShape[], farm: string): boolean {
  return shapes.some((shape) => {
    switch (shape) {
      case 'id': return key === farm
      case 'farm:id': return key === `farm:${farm}`
      case 'id:': return key.startsWith(`${farm}:`)
      case 'farm:id:': return key.startsWith(`farm:${farm}:`)
      case ':id': return key.slice(key.lastIndexOf(':') + 1) === farm && key.includes(':')
      default: return false
    }
  })
}

function parse(valueJson: string): unknown {
  try {
    return JSON.parse(valueJson)
  }
  catch {
    return undefined
  }
}

/** The holding an index row or a pre-scoping row points at, if any. */
function farmOf(value: unknown): number | null {
  if (typeof value === 'number')
    return value
  if (value && typeof value === 'object' && 'farmId' in value) {
    const id = Number((value as { farmId: unknown }).farmId)
    return Number.isSafeInteger(id) ? id : null
  }
  return null
}

/** Replace every string equal to `address` (any case) with a placeholder. */
function scrubAddress(value: unknown, address: string): { value: unknown, changed: boolean } {
  if (typeof value === 'string')
    return value.trim().toLowerCase() === address ? { value: '[erased]', changed: true } : { value, changed: false }
  if (Array.isArray(value)) {
    let changed = false
    const out = value.map((item) => {
      const next = scrubAddress(item, address)
      changed ||= next.changed
      return next.value
    })
    return { value: out, changed }
  }
  if (value && typeof value === 'object') {
    let changed = false
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      const next = scrubAddress(v, address)
      changed ||= next.changed
      out[k] = next.value
    }
    return { value: out, changed }
  }
  return { value, changed: false }
}

/**
 * Erase the operational records of `farmIds`, which the caller has already
 * established the account owns outright, and the account's own KV rows.
 *
 * One transaction on the operational store: it either all goes or none of it
 * does, and a rerun finds nothing left to do.
 */
export function eraseHoldingKv(farmIds: readonly number[], userId: number, email: string): HoldingKvErasure {
  const farms = new Set(farmIds.map(String))
  const address = email.trim().toLowerCase()
  const result: HoldingKvErasure = { deleted: {}, rewritten: {}, retained: {} }
  const count = (bucket: Record<string, number>, namespace: string, n: number) => {
    if (n > 0)
      bucket[namespace] = (bucket[namespace] ?? 0) + n
  }

  const streamKeys: Array<{ keyId: string, farmId: number }> = []
  opsKvTransaction(() => {
    // Key ids first: the quota counters are keyed by them, not by the holding.
    const keyIds = new Set<string>()
    for (const row of opsKvRows('api_keys:farm')) {
      if (!farms.has(row.key))
        continue
      const records = parse(row.valueJson)
      for (const record of Array.isArray(records) ? records : []) {
        const id = (record as { id?: unknown })?.id
        if (typeof id === 'string' && id) {
          keyIds.add(id)
          streamKeys.push({ keyId: id, farmId: Number(row.key) })
        }
      }
    }

    for (const [namespace, policy] of Object.entries(HOLDING_KV_POLICY)) {
      const rows = policy.kind === 'global' || policy.kind === 'transient' ? [] : opsKvRows(namespace)
      if (policy.kind === 'key') {
        const doomed = rows.filter((row) => {
          for (const farm of farms) {
            if (keyMatches(row.key, policy.shapes, farm))
              return true
          }
          // Pre-scoping rows of devices and canaries carry the holding in their value.
          return (namespace === 'edge_enroll_dev' || namespace === 'holding_canary_tokens')
            && !row.key.startsWith('farm:') && farms.has(String(farmOf(parse(row.valueJson))))
        })
        count(result.deleted, namespace, opsKvDeleteKeys(namespace, doomed.map(row => row.key)))
      }
      else if (policy.kind === 'value') {
        const doomed = namespace === 'api_key_quota_hits'
          ? rows.filter(row => keyIds.has(row.key))
          : rows.filter(row => farms.has(String(farmOf(parse(row.valueJson)))))
        count(result.deleted, namespace, opsKvDeleteKeys(namespace, doomed.map(row => row.key)))
      }
      else if (policy.kind === 'user') {
        const doomed = rows.filter(row => row.key.startsWith(`${userId}:`))
        count(result.deleted, namespace, opsKvDeleteKeys(namespace, doomed.map(row => row.key)))
      }
      else if (policy.kind === 'rewrite') {
        for (const row of rows) {
          const value = parse(row.valueJson)
          if (namespace === 'team:email_index' && Array.isArray(value)) {
            const kept = value.filter(id => !farms.has(String(id)))
            if (kept.length === value.length)
              continue
            if (kept.length === 0)
              count(result.deleted, namespace, opsKvDeleteKeys(namespace, [row.key]))
            else if (opsKvReplaceValue(namespace, row.key, kept))
              count(result.rewritten, namespace, 1)
          }
          else if (namespace === 'holding_feature_killswitch' && value && typeof value === 'object') {
            const overrides = (value as { holdingOverrides?: Record<string, unknown> }).holdingOverrides
            if (!overrides || ![...farms].some(farm => Object.hasOwn(overrides, farm)))
              continue
            const next = Object.fromEntries(Object.entries(overrides).filter(([farm]) => !farms.has(farm)))
            if (opsKvReplaceValue(namespace, row.key, { ...value, holdingOverrides: next }))
              count(result.rewritten, namespace, 1)
          }
        }
      }
      else if (policy.kind === 'retain') {
        for (const row of rows) {
          const farm = row.key.split(':')[0] ?? ''
          if (!farms.has(farm))
            continue
          count(result.retained, namespace, 1)
          if (!address)
            continue
          const scrubbed = scrubAddress(parse(row.valueJson), address)
          if (scrubbed.changed && opsKvReplaceValue(namespace, row.key, scrubbed.value))
            count(result.rewritten, namespace, 1)
        }
      }
    }
  })

  // A key that is gone must stop streaming now, not when its socket next reads.
  for (const { keyId, farmId } of streamKeys)
    closeHoldingStreamsForApiKey(keyId, farmId)

  return result
}
