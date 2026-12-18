import { Buffer } from 'node:buffer'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

/**
 * Honey-Token Canary Tripwires (`of_canary_...`) & Dock mTLS Certificate Pinning.
 */

export interface HoldingCanaryRecord {
  canaryId: string
  farmId: number
  tokenHash: string
  placementLabel: string
  createdAt: string
  triggeredCount: number
  lastTriggeredAt: string | null
}

const CANARY_NS = 'holding_canary_tokens'
const MAX_CANARIES_PER_FARM = 50

export function mintHoldingCanaryToken(farmId: number, placementLabel: string, actor = 'holding-admin'): {
  plaintext: string
  record: HoldingCanaryRecord
} {
  const existingCount = listHoldingCanaries(farmId).length
  if (existingCount >= MAX_CANARIES_PER_FARM) {
    throw new RangeError(`Maximum of ${MAX_CANARIES_PER_FARM} canary tokens per holding reached.`)
  }
  const plaintext = `of_canary_${randomBytes(20).toString('base64url')}`
  const tokenHash = createHash('sha256').update(plaintext).digest('hex')
  const record: HoldingCanaryRecord = {
    canaryId: `cnr-${tokenHash.slice(0, 12)}`,
    farmId,
    tokenHash,
    placementLabel: placementLabel.trim().slice(0, 120) || 'Decoy credential',
    createdAt: new Date().toISOString(),
    triggeredCount: 0,
    lastTriggeredAt: null,
  }
  opsKvSet(CANARY_NS, tokenHash, record, null)
  recordHoldingAudit(farmId, {
    actor,
    action: 'security.canary_token_minted',
    target: record.placementLabel,
    outcome: 'allow',
    metadata: { canaryId: record.canaryId },
  })
  return { plaintext, record }
}

export function checkCanaryTripwire(candidate: string, clientIp?: string | null): { tripped: boolean, record?: HoldingCanaryRecord } {
  const clean = candidate.trim()
  if (!clean.startsWith('of_canary_'))
    return { tripped: false }

  const tokenHash = createHash('sha256').update(clean).digest('hex')
  const existing = opsKvGet<HoldingCanaryRecord>(CANARY_NS, tokenHash)
  if (!existing)
    return { tripped: false }

  const updated: HoldingCanaryRecord = {
    ...existing,
    triggeredCount: existing.triggeredCount + 1,
    lastTriggeredAt: new Date().toISOString(),
  }
  opsKvSet(CANARY_NS, tokenHash, updated, null)

  recordHoldingAudit(existing.farmId, {
    actor: 'unknown_intruder',
    action: 'security.canary_token_tripped',
    target: existing.placementLabel,
    outcome: 'deny',
    ip: clientIp,
    metadata: { canaryId: existing.canaryId, triggeredCount: updated.triggeredCount },
  })
  return { tripped: true, record: updated }
}

export function listHoldingCanaries(farmId: number): HoldingCanaryRecord[] {
  return opsKvList<HoldingCanaryRecord>(CANARY_NS)
    .map(i => i.value)
    .filter(c => c.farmId === farmId)
}

export function totalCanaryTriggers(): number {
  let sum = 0
  for (const row of opsKvList<HoldingCanaryRecord>(CANARY_NS))
    sum += row.value.triggeredCount
  return sum
}

function normHex(raw: string): string {
  return raw.trim().replace(/^sha256[:=]/i, '').replace(/:/g, '').toLowerCase()
}

export function verifyDockMtlsPin(input: {
  presentedSha256: string
  pinnedSha256List: string[]
  certNotAfterIso?: string
  nowMs?: number
}): { valid: boolean, daysRemaining: number | null, renewalWarning: boolean, reason?: string } {
  const nowMs = input.nowMs ?? Date.now()
  const presented = normHex(input.presentedSha256)
  if (!/^[a-f0-9]{64}$/.test(presented))
    return { valid: false, daysRemaining: null, renewalWarning: false, reason: 'invalid_fingerprint' }

  const pBuf = Buffer.from(presented, 'utf8')
  const matched = input.pinnedSha256List.map(normHex).some((pin) => {
    if (!/^[a-f0-9]{64}$/.test(pin))
      return false
    const b = Buffer.from(pin, 'utf8')
    return b.length === pBuf.length && timingSafeEqual(b, pBuf)
  })
  if (!matched)
    return { valid: false, daysRemaining: null, renewalWarning: false, reason: 'certificate_not_pinned' }

  let daysRemaining: number | null = null
  let renewalWarning = false
  if (input.certNotAfterIso) {
    const expMs = Date.parse(input.certNotAfterIso)
    if (!Number.isFinite(expMs))
      return { valid: false, daysRemaining: null, renewalWarning: true, reason: 'invalid_expiry_timestamp' }
    daysRemaining = Number(((expMs - nowMs) / 86_400_000).toFixed(1))
    if (daysRemaining <= 0)
      return { valid: false, daysRemaining, renewalWarning: true, reason: 'certificate_expired' }
    renewalWarning = daysRemaining <= 21
  }
  return { valid: true, daysRemaining, renewalWarning }
}
