import { Buffer } from 'node:buffer'
import { generateKeyPairSync, sign, verify } from 'node:crypto'
import { opsKvGet, opsKvSet, opsKvSetIfAbsent, opsKvTransaction, opsKvUpdate } from '../sqlite-kv'
import { openPrivateKeyPem, sealPrivateKeyPem } from './key-material'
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
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
const ED25519_SIG_HEX_RE = /^[0-9a-f]{128}$/i
const MAX_TELEMETRY_FORWARD_JUMP = 1024

function canonicalSthPayload(sth: Omit<HoldingSignedTreeHead, 'signatureHex' | 'publicKeyPem'>): Buffer {
  return Buffer.from(
    JSON.stringify(['openfarm.ing:sth:v1', sth.farmId, sth.treeSize, sth.rootHashHex.toLowerCase(), sth.timestampMs]),
    'utf8',
  )
}

function getOrCreateHoldingSthKeypair(farmId: number): StoredKeyPair {
  const key = `farm:${farmId}`
  const existing = opsKvGet<StoredKeyPair>(NS_STH_KEY, key)
  if (existing && existing.publicKeyPem && existing.privateKeyPem) {
    return {
      publicKeyPem: existing.publicKeyPem,
      privateKeyPem: openPrivateKeyPem(NS_STH_KEY, farmId, existing.privateKeyPem),
    }
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const inserted = opsKvSetIfAbsent(NS_STH_KEY, key, {
    publicKeyPem: pubPem,
    privateKeyPem: sealPrivateKeyPem(NS_STH_KEY, farmId, privPem),
  })
  if (!inserted) {
    const winner = opsKvGet<StoredKeyPair>(NS_STH_KEY, key)
    if (winner && winner.publicKeyPem && winner.privateKeyPem) {
      return {
        publicKeyPem: winner.publicKeyPem,
        privateKeyPem: openPrivateKeyPem(NS_STH_KEY, farmId, winner.privateKeyPem),
      }
    }
  }
  return { publicKeyPem: pubPem, privateKeyPem: privPem }
}

export function getHoldingSthPublicKey(farmId: number): string | null {
  return opsKvGet<StoredKeyPair>(NS_STH_KEY, `farm:${farmId}`)?.publicKeyPem ?? null
}

/**
 * Read-only accessor for GET endpoints (no state mutation on GET).
 */
export function getLatestHoldingSignedTreeHead(farmId: number): HoldingSignedTreeHead | null {
  return opsKvGet<HoldingSignedTreeHead>(NS_STH_LAST, `farm:${farmId}`)
}

export function issueHoldingSignedTreeHead(farmId: number, timestampMs = Date.now()): {
  sth: HoldingSignedTreeHead
  previousSth: HoldingSignedTreeHead | null
  consistentExtension: boolean
} {
  const safeTs = Number.isFinite(timestampMs) && timestampMs > 0 ? Math.floor(timestampMs) : Date.now()
  const keypair = getOrCreateHoldingSthKeypair(farmId)
  return opsKvTransaction(() => {
    const anchor = buildHoldingAuditMerkleAnchor(farmId, 250)
    const previous = opsKvGet<HoldingSignedTreeHead>(NS_STH_LAST, `farm:${farmId}`)
    const committedTreeSize = anchor.leafCount

    const payload = canonicalSthPayload({
      farmId,
      treeSize: committedTreeSize,
      rootHashHex: anchor.root,
      timestampMs: safeTs,
    })
    const sig = sign(null, payload, keypair.privateKeyPem).toString('hex')
    const sth: HoldingSignedTreeHead = {
      farmId,
      treeSize: committedTreeSize,
      rootHashHex: anchor.root,
      timestampMs: safeTs,
      signatureHex: sig,
      publicKeyPem: keypair.publicKeyPem,
    }

    const consistentExtension = previous ? verifyHoldingSthExtension(previous, sth, keypair.publicKeyPem).ok : true
    if (consistentExtension) {
      opsKvSet(NS_STH_LAST, `farm:${farmId}`, sth)
    }

    return {
      sth,
      previousSth: previous,
      consistentExtension,
    }
  })
}

export function verifyHoldingSignedTreeHead(
  sth: HoldingSignedTreeHead,
  trustedPublicKeyPem?: string,
): boolean {
  if (
    !sth
    || typeof sth !== 'object'
    || !Number.isSafeInteger(sth.farmId)
    || sth.farmId <= 0
    || !Number.isSafeInteger(sth.treeSize)
    || sth.treeSize < 0
    || !Number.isFinite(sth.timestampMs)
    || sth.timestampMs <= 0
    || typeof sth.rootHashHex !== 'string'
    || !SHA256_HEX_RE.test(sth.rootHashHex)
    || typeof sth.signatureHex !== 'string'
    || !ED25519_SIG_HEX_RE.test(sth.signatureHex)
  ) {
    return false
  }
  const verifyKey = trustedPublicKeyPem ?? getHoldingSthPublicKey(sth.farmId)
  if (!verifyKey) return false
  try {
    const payload = canonicalSthPayload({
      farmId: sth.farmId,
      treeSize: sth.treeSize,
      rootHashHex: sth.rootHashHex,
      timestampMs: sth.timestampMs,
    })
    return verify(null, payload, verifyKey, Buffer.from(sth.signatureHex, 'hex'))
  }
  catch {
    return false
  }
}

export function verifyHoldingSthExtension(
  older: HoldingSignedTreeHead,
  newer: HoldingSignedTreeHead,
  trustedPublicKeyPem?: string,
): { ok: boolean, reason?: string } {
  if (!older || !newer) {
    return { ok: false, reason: 'Both older and newer Signed Tree Heads are required' }
  }
  if (older.farmId !== newer.farmId) {
    return { ok: false, reason: 'Signed Tree Heads belong to different holdings' }
  }
  if (older.publicKeyPem !== newer.publicKeyPem) {
    return { ok: false, reason: 'Signed Tree Head signer public keys do not match' }
  }
  const key = trustedPublicKeyPem ?? getHoldingSthPublicKey(older.farmId)
  if (!key) {
    return { ok: false, reason: 'No server-trusted STH verification key registered for this holding' }
  }
  if (!verifyHoldingSignedTreeHead(older, key)) {
    return { ok: false, reason: 'Older Signed Tree Head failed Ed25519 verification' }
  }
  if (!verifyHoldingSignedTreeHead(newer, key)) {
    return { ok: false, reason: 'Newer Signed Tree Head failed Ed25519 verification' }
  }
  if (newer.treeSize < older.treeSize) {
    return { ok: false, reason: `Log rollback detected (${newer.treeSize} < ${older.treeSize})` }
  }
  if (newer.timestampMs < older.timestampMs) {
    return { ok: false, reason: 'Newer checkpoint timestamp precedes older checkpoint' }
  }
  if (newer.treeSize === older.treeSize && newer.rootHashHex.toLowerCase() !== older.rootHashHex.toLowerCase()) {
    return { ok: false, reason: 'Split-view equivocation detected (identical treeSize with divergent Merkle root)' }
  }
  return { ok: true }
}

export function acceptTelemetrySequence(
  farmId: number,
  deviceId: string,
  sequence: number,
  maxReorderWindow = 16,
  maxForwardJump = MAX_TELEMETRY_FORWARD_JUMP,
): TelemetrySequenceDecision {
  const cleanDevice = String(deviceId ?? '').trim()
  if (!cleanDevice || !Number.isSafeInteger(sequence) || sequence < 0) {
    return {
      accepted: false,
      deviceId: cleanDevice,
      sequence,
      highestSequence: -1,
      reason: 'Sequence number must be a non-negative safe integer',
    }
  }
  const safeWindow = Number.isFinite(maxReorderWindow) ? Math.max(0, Math.min(256, Math.floor(maxReorderWindow))) : 16
  const safeJump = Number.isFinite(maxForwardJump) ? Math.max(1, Math.floor(maxForwardJump)) : MAX_TELEMETRY_FORWARD_JUMP

  const key = `farm:${farmId}:device:${cleanDevice}`
  return opsKvUpdate<DeviceSeqState, TelemetrySequenceDecision>(
    NS_TELEMETRY_SEQ,
    key,
    (existing) => {
      if (!existing) {
        const next: DeviceSeqState = {
          highestSeq: sequence,
          seen: [sequence],
          updatedAt: new Date().toISOString(),
        }
        return {
          value: next,
          ttlSeconds: null,
          result: {
            accepted: true,
            deviceId: cleanDevice,
            sequence,
            highestSequence: sequence,
          },
        }
      }

      if (existing.seen.includes(sequence)) {
        return {
          value: existing,
          ttlSeconds: null,
          result: {
            accepted: false,
            deviceId: cleanDevice,
            sequence,
            highestSequence: existing.highestSeq,
            reason: `Duplicate telemetry sequence ${sequence} rejected (replay protection)`,
          },
        }
      }

      if (sequence < existing.highestSeq - safeWindow) {
        return {
          value: existing,
          ttlSeconds: null,
          result: {
            accepted: false,
            deviceId: cleanDevice,
            sequence,
            highestSequence: existing.highestSeq,
            reason: `Stale sequence ${sequence} outside reorder window ${safeWindow} below ${existing.highestSeq}`,
          },
        }
      }

      if (sequence > existing.highestSeq + safeJump) {
        return {
          value: existing,
          ttlSeconds: null,
          result: {
            accepted: false,
            deviceId: cleanDevice,
            sequence,
            highestSequence: existing.highestSeq,
            reason: `Forward sequence jump ${sequence - existing.highestSeq} exceeds maximum allowed jump (${safeJump})`,
          },
        }
      }

      const nextHighest = Math.max(existing.highestSeq, sequence)
      const pruned = [...existing.seen, sequence].filter(s => s >= nextHighest - safeWindow)
      const next: DeviceSeqState = {
        highestSeq: nextHighest,
        seen: pruned,
        updatedAt: new Date().toISOString(),
      }
      return {
        value: next,
        ttlSeconds: null,
        result: {
          accepted: true,
          deviceId: cleanDevice,
          sequence,
          highestSequence: nextHighest,
        },
      }
    },
  )
}
