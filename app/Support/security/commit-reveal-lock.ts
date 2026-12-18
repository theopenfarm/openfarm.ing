import { Buffer } from 'node:buffer'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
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
}

const NS_COMMIT = 'holding_commit_reveal'

function loadCommitments(farmId: number): StoredCommitment[] {
  return opsKvGet<StoredCommitment[]>(NS_COMMIT, String(farmId)) ?? []
}

function saveCommitments(farmId: number, list: StoredCommitment[]): void {
  // Never silently evict unrevealed commitments while revealed history can be pruned first.
  const maxItems = 100
  if (list.length <= maxItems) {
    opsKvSet(NS_COMMIT, String(farmId), list, null)
    return
  }
  const unrevealed = list.filter(c => c.revealedAt === null)
  const revealed = list.filter(c => c.revealedAt !== null)
  const keepRevealed = Math.max(0, maxItems - unrevealed.length)
  const kept = [...unrevealed.slice(-maxItems), ...revealed.slice(-keepRevealed)]
    .sort((a, b) => a.committedAt.localeCompare(b.committedAt))
  opsKvSet(NS_COMMIT, String(farmId), kept, null)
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
  }
  const list = loadCommitments(input.farmId)
  list.push(record)
  saveCommitments(input.farmId, list)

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
  const list = loadCommitments(input.farmId)
  const record = list.find(c => c.id === input.commitmentId)
  if (!record) return { ok: false, valid: false, error: 'Commitment not found on this holding.' }
  if (record.revealedAt !== null) {
    return {
      ok: false,
      valid: false,
      alreadyRevealed: true,
      record,
      error: 'Commitment has already been revealed and is immutable.',
    }
  }

  const canonical = serializePayload(input.payload)
  const recomputed = createHash('sha256').update(`${input.saltHex}:${canonical}`, 'utf8').digest('hex')
  const a = Buffer.from(record.commitmentHex, 'utf8')
  const b = Buffer.from(recomputed, 'utf8')
  const valid = a.length === b.length && timingSafeEqual(a, b)

  record.revealedAt = new Date().toISOString()
  record.revealedValid = valid
  saveCommitments(input.farmId, list)

  recordHoldingAudit(input.farmId, {
    actor: input.actor,
    action: 'crypto.commitment_revealed',
    target: record.id,
    outcome: valid ? 'allow' : 'deny',
    metadata: { valid },
  })
  return { ok: true, valid, record }
}
