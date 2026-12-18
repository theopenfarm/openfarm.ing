import { Buffer } from 'node:buffer'
import { generateKeyPairSync, sign, verify } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
import { buildHoldingAuditMerkleAnchor } from './merkle-audit'

/**
 * Ed25519 Signed Tree Head (STH) Audit Checkpoints &
 * Per-Device Monotonic Telemetry Sequence Guard.
 */

export interface HoldingSignedTreeHead {
  farmId: number
  treeSize: number
  rootHashHex: string
  timestampMs: number
  signatureHex: string
  publicKeyPem: string
}

export interface TelemetrySequenceDecision {
  accepted: boolean
  deviceId: string
  sequence: number
  highestSequence: number
  reason?: string
}

interface StoredKeyPair {
  publicKeyPem: string
  privateKeyPem: string
}

interface DeviceSeqState {
  highestSeq: number
  seen: number[]
  updatedAt: string
}

const NS_STH_KEY = 'holding_sth_keypair'
const NS_STH_LAST = 'holding_sth_latest'
const NS_TELEMETRY_SEQ = 'holding_telemetry_seq'

function canonicalSthPayload(sth: Omit<HoldingSignedTreeHead, 'signatureHex' | 'publicKeyPem'>): Buffer {
  return Buffer.from(`openfarm.ing:sth:v1:${sth.farmId}:${sth.treeSize}:${sth.rootHashHex}:${sth.timestampMs}`, 'utf8')
}

function getOrCreateHoldingSthKeypair(farmId: number): StoredKeyPair {
  const existing = opsKvGet<StoredKeyPair>(NS_STH_KEY, `farm:${farmId}`)
  if (existing && existing.publicKeyPem && existing.privateKeyPem) {
    return existing
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const created: StoredKeyPair = {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  opsKvSet(NS_STH_KEY, `farm:${farmId}`, created)
  return created
}

export function issueHoldingSignedTreeHead(farmId: number, timestampMs = Date.now()): {
  sth: HoldingSignedTreeHead
  previousSth: HoldingSignedTreeHead | null
  consistentExtension: boolean
} {
  const anchor = buildHoldingAuditMerkleAnchor(farmId, 200)
  const keypair = getOrCreateHoldingSthKeypair(farmId)
  const previous = opsKvGet<HoldingSignedTreeHead>(NS_STH_LAST, `farm:${farmId}`)

  const payload = canonicalSthPayload({
    farmId,
    treeSize: anchor.leafCount,
    rootHashHex: anchor.root,
    timestampMs,
  })
  const sig = sign(null, payload, keypair.privateKeyPem).toString('hex')
  const sth: HoldingSignedTreeHead = {
    farmId,
    treeSize: anchor.leafCount,
    rootHashHex: anchor.root,
    timestampMs,
    signatureHex: sig,
    publicKeyPem: keypair.publicKeyPem,
  }

  const consistentExtension = previous ? verifyHoldingSthExtension(previous, sth).ok : true
  opsKvSet(NS_STH_LAST, `farm:${farmId}`, sth)

  return {
    sth,
    previousSth: previous,
    consistentExtension,
  }
}

export function verifyHoldingSignedTreeHead(sth: HoldingSignedTreeHead): boolean {
  try {
    const payload = canonicalSthPayload({
      farmId: sth.farmId,
      treeSize: sth.treeSize,
      rootHashHex: sth.rootHashHex,
      timestampMs: sth.timestampMs,
    })
    return verify(null, payload, sth.publicKeyPem, Buffer.from(sth.signatureHex, 'hex'))
  }
  catch {
    return false
  }
}

export function verifyHoldingSthExtension(
  older: HoldingSignedTreeHead,
  newer: HoldingSignedTreeHead,
): { ok: boolean, reason?: string } {
  if (!verifyHoldingSignedTreeHead(older)) {
    return { ok: false, reason: 'Older Signed Tree Head failed Ed25519 verification' }
  }
  if (!verifyHoldingSignedTreeHead(newer)) {
    return { ok: false, reason: 'Newer Signed Tree Head failed Ed25519 verification' }
  }
  if (older.farmId !== newer.farmId) {
    return { ok: false, reason: 'Signed Tree Heads belong to different holdings' }
  }
  if (newer.treeSize < older.treeSize) {
    return { ok: false, reason: `Log rollback detected (${newer.treeSize} < ${older.treeSize})` }
  }
  if (newer.timestampMs < older.timestampMs) {
    return { ok: false, reason: 'Newer checkpoint timestamp precedes older checkpoint' }
  }
  if (newer.treeSize === older.treeSize && newer.rootHashHex !== older.rootHashHex) {
    return { ok: false, reason: 'Split-view equivocation detected (identical treeSize with divergent Merkle root)' }
  }
  return { ok: true }
}

export function acceptTelemetrySequence(
  farmId: number,
  deviceId: string,
  sequence: number,
  maxReorderWindow = 16,
): TelemetrySequenceDecision {
  if (!Number.isInteger(sequence) || sequence < 0) {
    return {
      accepted: false,
      deviceId,
      sequence,
      highestSequence: -1,
      reason: 'Sequence number must be a non-negative integer',
    }
  }

  const key = `farm:${farmId}:device:${deviceId}`
  const existing = opsKvGet<DeviceSeqState>(NS_TELEMETRY_SEQ, key)

  if (!existing) {
    opsKvSet(NS_TELEMETRY_SEQ, key, {
      highestSeq: sequence,
      seen: [sequence],
      updatedAt: new Date().toISOString(),
    })
    return {
      accepted: true,
      deviceId,
      sequence,
      highestSequence: sequence,
    }
  }

  if (existing.seen.includes(sequence)) {
    return {
      accepted: false,
      deviceId,
      sequence,
      highestSequence: existing.highestSeq,
      reason: `Duplicate telemetry sequence ${sequence} rejected (replay protection)`,
    }
  }

  if (sequence < existing.highestSeq - maxReorderWindow) {
    return {
      accepted: false,
      deviceId,
      sequence,
      highestSequence: existing.highestSeq,
      reason: `Stale sequence ${sequence} outside reorder window ${maxReorderWindow} below ${existing.highestSeq}`,
    }
  }

  const nextHighest = Math.max(existing.highestSeq, sequence)
  const pruned = [...existing.seen, sequence].filter(s => s >= nextHighest - maxReorderWindow)
  opsKvSet(NS_TELEMETRY_SEQ, key, {
    highestSeq: nextHighest,
    seen: pruned,
    updatedAt: new Date().toISOString(),
  })

  return {
    accepted: true,
    deviceId,
    sequence,
    highestSequence: nextHighest,
  }
}
