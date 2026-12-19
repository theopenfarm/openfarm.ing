import { Buffer } from 'node:buffer'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { opsKvUpdate } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'
import { canonicalJson } from './privacy'

/**
 * Cryptographic Commit-Reveal Vault for Pre-Flight Mission Locking,
 * Pre-Harvest Yield Attestations, and Sealed Cooperative Tenders.
 */

export interface StoredCommitment {
  id: string
  farmId: number
  label: string
  category: 'mission_plan' | 'yield_estimate' | 'sealed_tender' | 'inspection'
  commitmentHex: string
  committedAt: string
  revealedAt: string | null
  revealedValid: boolean | null
  failedAttempts?: number
}

const NS_COMMIT = 'holding_commit_reveal'
const MAX_COMMITMENTS = 100
const MAX_FAILED_REVEALS = 5

function pruneCommitments(list: StoredCommitment[]): StoredCommitment[] {
  if (list.length <= MAX_COMMITMENTS)
    return list
  const unrevealed = list.filter(c => c.revealedAt === null)
  const revealed = list.filter(c => c.revealedAt !== null)
  const keepRevealed = Math.max(0, MAX_COMMITMENTS - unrevealed.length)
  return [
    ...unrevealed.slice(-MAX_COMMITMENTS),
    ...(keepRevealed > 0 ? revealed.slice(-keepRevealed) : []),
  ].sort((a, b) => a.committedAt.localeCompare(b.committedAt))
}

function serializePayload(payload: string | Record<string, unknown>): string {
  return typeof payload === 'string' ? payload : canonicalJson(payload)
}

export function lockHoldingCommitment(input: {
  farmId: number
  label: string
  category: StoredCommitment['category']
  payload: string | Record<string, unknown>
  actor: string
}): { record: StoredCommitment, saltHex: string } {
  const saltHex = randomBytes(16).toString('hex')
  const canonical = serializePayload(input.payload)
  const commitmentHex = createHash('sha256').update(`${saltHex}:${canonical}`, 'utf8').digest('hex')

  const record: StoredCommitment = {
    id: `cmt_${randomUUID().slice(0, 10)}`,
    farmId: input.farmId,
    label: input.label.trim().slice(0, 120) || 'Mission commitment',
    category: input.category,
    commitmentHex,
    committedAt: new Date().toISOString(),
    revealedAt: null,
    revealedValid: null,
    failedAttempts: 0,
  }
  opsKvUpdate<StoredCommitment[], StoredCommitment>(
    NS_COMMIT,
    String(input.farmId),
    (current) => {
      const next = pruneCommitments([...(current ?? []), record])
      return { value: next, ttlSeconds: null, result: record }
    },
  )

  recordHoldingAudit(input.farmId, {
    actor: input.actor,
    action: 'crypto.commitment_locked',
    target: `${record.category}:${record.label}`,
    outcome: 'allow',
    metadata: { commitmentId: record.id, commitmentPrefix: commitmentHex.slice(0, 16) },
  })
  return { record, saltHex }
}

export function revealHoldingCommitment(input: {
  farmId: number
  commitmentId: string
  saltHex: string
  payload: string | Record<string, unknown>
  actor: string
}): { ok: boolean, valid: boolean, alreadyRevealed?: boolean, record?: StoredCommitment, error?: string } {
  const canonical = serializePayload(input.payload)
  const outcome = opsKvUpdate<
    StoredCommitment[],
    { ok: boolean, valid: boolean, alreadyRevealed?: boolean, record?: StoredCommitment, error?: string, audited?: boolean }
  >(
    NS_COMMIT,
    String(input.farmId),
    (current) => {
      const list = [...(current ?? [])]
      const idx = list.findIndex(c => c.id === input.commitmentId)
      if (idx === -1) {
        return { value: list, ttlSeconds: null, result: { ok: false, valid: false, error: 'Commitment not found on this holding.' } }
      }
      const record = { ...list[idx]! }
      if (record.revealedAt !== null) {
        return {
          value: list,
          ttlSeconds: null,
          result: {
            ok: false,
            valid: false,
            alreadyRevealed: true,
            record,
            error: 'Commitment has already been revealed and is immutable.',
          },
        }
      }

      const recomputed = createHash('sha256').update(`${input.saltHex}:${canonical}`, 'utf8').digest('hex')
      const a = Buffer.from(record.commitmentHex, 'utf8')
      const b = Buffer.from(recomputed, 'utf8')
      const valid = a.length === b.length && timingSafeEqual(a, b)

      if (valid) {
        record.revealedAt = new Date().toISOString()
        record.revealedValid = true
      }
      else {
        const attempts = (record.failedAttempts ?? 0) + 1
        record.failedAttempts = attempts
        if (attempts >= MAX_FAILED_REVEALS) {
          record.revealedAt = new Date().toISOString()
          record.revealedValid = false
        }
      }
      list[idx] = record
      return { value: pruneCommitments(list), ttlSeconds: null, result: { ok: true, valid, record, audited: true } }
    },
  )

  if (outcome.audited && outcome.record) {
    recordHoldingAudit(input.farmId, {
      actor: input.actor,
      action: 'crypto.commitment_revealed',
      target: outcome.record.id,
      outcome: outcome.valid ? 'allow' : 'deny',
      metadata: { valid: outcome.valid, failedAttempts: outcome.record.failedAttempts ?? 0 },
    })
  }
  return {
    ok: outcome.ok,
    valid: outcome.valid,
    ...(outcome.alreadyRevealed !== undefined ? { alreadyRevealed: outcome.alreadyRevealed } : {}),
    ...(outcome.record ? { record: outcome.record } : {}),
    ...(outcome.error ? { error: outcome.error } : {}),
  }
}
