import type { OpsKvRowImage } from '../sqlite-kv'
import { closeHoldingStreamsForApiKey } from '../realtime/stream-hub'
import { opsKvDeleteKeys, opsKvReplaceValue, opsKvRestoreRows, opsKvRows, opsKvTransaction } from '../sqlite-kv'
import { STATUTORY_RETENTION } from '../statutory-retention'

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
 * - `rewrite`: a shared row with a per-holding entry inside; only that entry
 *   goes. The person's own row of `team:email_index` goes whole.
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
  'alerts:outbox': byIdPrefix,
  'alerts:outcomes': byIdPrefix,
  'alerts:escalations': byIdPrefix,
  'alerts:streamed': byIdPrefix,
  'alerts:told': byIdPrefix,
  'alerts:announced': byIdPrefix,
  'security_duress_pending': byIdPrefix,
  // Which of our staff looked today, keyed by holding and person.
  'staff_views': byIdPrefix,
  'api_keys:farm': byId,
  // A grant the person holds on someone else's holding ends with the account:
  // it is revoked and no longer names them (see eraseHoldingKv).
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
  'security_emergency_passes': byIdPrefix,
  'wildlife:kitzrettung_sessions': byIdPrefix,
  // Links the person made on someone else's holding go too.
  'holding_calendar_links': byIdPrefix,
  'wildlife:kitzrettung_rescues': byIdPrefix,
  'wildlife:kitzrettung_releases': byIdPrefix,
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
  'holding_feature_killswitch_override': { kind: 'key', shapes: [':id'] },
  'digest:sent': { kind: 'key', shapes: [':id'] },
  'api_keys:prefix_idx': { kind: 'value' },
  'holding_canary_index': { kind: 'value' },
  'edge_enroll_boot': { kind: 'value' },
  'drone_link:claim': { kind: 'value' },
  // No writer remains: device ids are per holding now. Old rows still go with their holding.
  'edge_enroll_owner': { kind: 'value' },
  'edge_enroll_key_owner': { kind: 'value' },
  'api_key_quota_hits': { kind: 'value' },
  'team:email_index': { kind: 'rewrite' },
  'holding_feature_killswitch': { kind: 'rewrite' },
  'phi_rei_lockouts': { kind: 'retain', basis: STATUTORY_RETENTION.plantProtection.basis },
  'tamg_vet_withdrawals': { kind: 'retain', basis: STATUTORY_RETENTION.veterinaryTreatments.basis },
  'fleet:blackbox': { kind: 'retain', basis: STATUTORY_RETENTION.flightLogs.basis },
  'holding_ai_act_ledger': { kind: 'retain', basis: STATUTORY_RETENTION.automatedDecisions.basis },
  'fleet:easa_occurrences': { kind: 'retain', basis: STATUTORY_RETENTION.aviationOccurrences.basis },
  'security:gdpr_breaches': { kind: 'retain', basis: STATUTORY_RETENTION.gdprBreachRegister.basis },
  'security:gdpr_dsar': { kind: 'retain', basis: STATUTORY_RETENTION.gdprConsentAndDsarProof.basis },
  'two_factor_enable_tries': { kind: 'transient', reason: 'no writer remains; rows expire after 15 minutes' },
  'two_factor_recovery_reveal': { kind: 'user' },
  'auth:2fa_attempts': { kind: 'transient', reason: 'keyed by a hashed sign-in challenge, gone after 10 minutes' },
  'auth:account_exists_notice': { kind: 'user' },
  'auth:sign_up_target': { kind: 'user' },
  'auth:step_up': { kind: 'transient', reason: 'keyed by a hash of the session token or sign-in challenge, gone after 5 minutes' },
  'auth:throttle': { kind: 'transient', reason: 'keyed by a hash of the address or account tried, gone after 15 minutes' },
  'auth:known_network': { kind: 'transient', reason: 'keyed by a hash of an address and a network together, gone 30 days after the last sign-in there' },
  'auth:2fa_inflight': { kind: 'transient', reason: 'keyed by a hashed sign-in challenge, gone after 15 seconds' },
  'drone_link:waiting': { kind: 'transient', reason: 'a drone nobody has connected yet, keyed by a hash of its setup code, gone after 15 minutes' },
  'edge_hmac_replay': { kind: 'transient', reason: 'keyed by a hash of the signed request, gone after 10 minutes' },
  'wildlife:kitzrettung': { kind: 'transient', reason: 'no writer remains; rescue marks of signed links, gone an hour after the link expired' },
  'ops:idempotency': { kind: 'transient', reason: 'no writer remains; rows expire' },
  'notifications:push_subs': { kind: 'user' },
  'notifications:snooze': { kind: 'user' },
  'notifications:live_activity_tokens': { kind: 'user' },
  'notifications:live_activity_states': { kind: 'transient', reason: 'live activity preview state, expires after 15 minutes' },
  'notifications:vapid': { kind: 'global' },
  'platform_slo_daily': { kind: 'global' },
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
  /** Grants on other farmers' holdings that ended with the account. */
  grantsEnded: number
  /**
   * Every row as it was before erasure touched it, so `restoreHoldingKv` can
   * put the store back when the database step then fails.
   */
  before: { deleted: OpsKvRowImage[], rewritten: OpsKvRowImage[] }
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

/**
 * Whether an operational row is one of the holding's own, by the namespace's
 * policy: keyed by the holding (`key`), or a statutory record keyed by it
 * (`retain`). The account export reads the rows this accepts, and erasure
 * deletes or keeps the same ones.
 */
export function kvRowBelongsToHolding(namespace: string, policy: HoldingKvPolicy, row: { key: string, valueJson: string }, farm: string): boolean {
  if (policy.kind === 'retain')
    return (row.key.split(':')[0] ?? '') === farm
  if (policy.kind !== 'key')
    return false
  if (keyMatches(row.key, policy.shapes, farm))
    return true
  // Pre-scoping rows of devices and canaries carry the holding in their value.
  return (namespace === 'edge_enroll_dev' || namespace === 'holding_canary_tokens')
    && !row.key.startsWith('farm:') && String(farmOf(parse(row.valueJson))) === farm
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
export function eraseHoldingKv(farmIds: readonly number[], userId: number, email: string, emailVerified: boolean): HoldingKvErasure {
  const farms = new Set(farmIds.map(String))
  const address = email.trim().toLowerCase()
  const result: HoldingKvErasure = { deleted: {}, rewritten: {}, retained: {}, grantsEnded: 0, before: { deleted: [], rewritten: [] } }
  const count = (bucket: Record<string, number>, namespace: string, n: number) => {
    if (n > 0)
      bucket[namespace] = (bucket[namespace] ?? 0) + n
  }
  type Row = ReturnType<typeof opsKvRows>[number]
  const image = (namespace: string, row: Row): OpsKvRowImage => ({ namespace, key: row.key, valueJson: row.valueJson, expiresAtMs: row.expiresAtMs })
  // Every write goes through these two, so each touched row's before-image is kept.
  const remove = (namespace: string, doomed: readonly Row[]): number => {
    result.before.deleted.push(...doomed.map(row => image(namespace, row)))
    return opsKvDeleteKeys(namespace, doomed.map(row => row.key))
  }
  const replace = (namespace: string, row: Row, value: unknown): boolean => {
    result.before.rewritten.push(image(namespace, row))
    return opsKvReplaceValue(namespace, row.key, value)
  }

  /**
   * Grants other farmers gave this address. The account they were for is
   * gone, and a live grant would attach to whoever registers the address
   * next, so each is revoked and no longer names the person. The holding's
   * owner still sees that a grant existed and when it ended.
   */
  const endGrantsToAddress = (rows: readonly Row[]): void => {
    const nowIso = new Date().toISOString()
    for (const row of rows) {
      const grants = parse(row.valueJson)
      if (!Array.isArray(grants) || !grants.some(grant => typeof grant?.email === 'string' && grant.email.trim().toLowerCase() === address))
        continue
      let ended = 0
      const next = grants.map((grant) => {
        if (typeof grant?.email !== 'string' || grant.email.trim().toLowerCase() !== address)
          return grant
        ended++
        return { ...grant, email: '[erased]', displayName: '[erased]', revokedAt: grant.revokedAt ?? nowIso }
      })
      if (replace('team:grants', row, next)) {
        count(result.rewritten, 'team:grants', 1)
        result.grantsEnded += ended
      }
    }
  }

  /** Tickets other holdings issued to this address: nobody who registers it next may report on them. */
  const releaseTicketsToAddress = (rows: readonly Row[]): void => {
    for (const row of rows) {
      const ticket = parse(row.valueJson) as { contractorEmail?: unknown } | null
      if (ticket?.contractorEmail === address && replace('maschinenring_tickets', row, { ...ticket, contractorEmail: null }))
        count(result.rewritten, 'maschinenring_tickets', 1)
    }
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
        const doomed = rows.filter(row => [...farms].some(farm => kvRowBelongsToHolding(namespace, policy, row, farm))
          || (namespace === 'holding_calendar_links' && (parse(row.valueJson) as { payload?: { userId?: unknown } } | undefined)?.payload?.userId === userId))
        count(result.deleted, namespace, remove(namespace, doomed))
        // An address nobody proved is theirs may be somebody else's, whose access stays.
        if (namespace === 'team:grants' && address && emailVerified)
          endGrantsToAddress(rows.filter(row => !doomed.includes(row)))
        if (namespace === 'maschinenring_tickets' && address && emailVerified)
          releaseTicketsToAddress(rows.filter(row => !doomed.includes(row)))
      }
      else if (policy.kind === 'value') {
        const doomed = namespace === 'api_key_quota_hits'
          ? rows.filter(row => keyIds.has(row.key))
          : rows.filter(row => farms.has(String(farmOf(parse(row.valueJson)))))
        count(result.deleted, namespace, remove(namespace, doomed))
      }
      else if (policy.kind === 'user') {
        const doomed = rows.filter(row => row.key === String(userId) || row.key.startsWith(`${userId}:`))
        count(result.deleted, namespace, remove(namespace, doomed))
      }
      else if (policy.kind === 'rewrite') {
        for (const row of rows) {
          const value = parse(row.valueJson)
          if (namespace === 'team:email_index' && address && emailVerified && row.key === address) {
            // The person's own index row: which holdings granted them access.
            count(result.deleted, namespace, remove(namespace, [row]))
          }
          else if (namespace === 'team:email_index' && Array.isArray(value)) {
            const kept = value.filter(id => !farms.has(String(id)))
            if (kept.length === value.length)
              continue
            if (kept.length === 0)
              count(result.deleted, namespace, remove(namespace, [row]))
            else if (replace(namespace, row, kept))
              count(result.rewritten, namespace, 1)
          }
          else if (namespace === 'holding_feature_killswitch' && value && typeof value === 'object') {
            const overrides = (value as { holdingOverrides?: Record<string, unknown> }).holdingOverrides
            if (!overrides || ![...farms].some(farm => Object.hasOwn(overrides, farm)))
              continue
            const next = Object.fromEntries(Object.entries(overrides).filter(([farm]) => !farms.has(farm)))
            if (replace(namespace, row, { ...value, holdingOverrides: next }))
              count(result.rewritten, namespace, 1)
          }
        }
      }
      else if (policy.kind === 'retain') {
        for (const row of rows) {
          if (![...farms].some(farm => kvRowBelongsToHolding(namespace, policy, row, farm)))
            continue
          count(result.retained, namespace, 1)
          if (!address)
            continue
          const scrubbed = scrubAddress(parse(row.valueJson), address)
          if (scrubbed.changed && replace(namespace, row, scrubbed.value))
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

/**
 * Undo `eraseHoldingKv`: the database step that follows it failed, so the
 * account still exists and must keep its keys, grants and records. One
 * transaction; a row written again since the erasure is left as it is now.
 */
export function restoreHoldingKv(erasure: HoldingKvErasure): number {
  // Deleted rows first, then edits newest first, so a row edited and then
  // deleted, or edited twice, ends with the value it had before erasure.
  return opsKvTransaction(() => opsKvRestoreRows(erasure.before.deleted, true) + opsKvRestoreRows([...erasure.before.rewritten].reverse(), false))
}
