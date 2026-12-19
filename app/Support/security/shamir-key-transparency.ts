import { Buffer } from 'node:buffer'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvUpdate } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

/**
 * Holding Master-Key GF(256) Shamir Escrow & Append-Only Public-Key Transparency Log.
 */

export interface HoldingShamirShare {
  id: number
  threshold: number
  totalShares?: number
  commitmentHex?: string
  dataHex: string
}

export interface HoldingKeyTransparencyEntry {
  epoch: number
  farmId: number
  deviceId: string
  publicKeySha256: string
  action: 'register' | 'rotate' | 'revoke'
  actor: string
  recordedAt: string
  previousEntryHash: string
  entryHash: string
}

const NS_KT = 'holding_key_transparency'
const MAX_SHAMIR_SECRET_BYTES = 4096
const MAX_SHAMIR_SHARES = 32
const MAX_KT_ENTRIES = 250

interface KeyTransparencyLogState {
  checkpoint: { epoch: number, entryHash: string } | null
  entries: HoldingKeyTransparencyEntry[]
}

function loadKtState(farmId: number): KeyTransparencyLogState {
  const raw = opsKvGet<KeyTransparencyLogState | HoldingKeyTransparencyEntry[]>(NS_KT, String(farmId))
  if (!raw)
    return { checkpoint: null, entries: [] }
  if (Array.isArray(raw))
    return { checkpoint: null, entries: raw }
  return {
    checkpoint: raw.checkpoint ?? null,
    entries: Array.isArray(raw.entries) ? raw.entries : [],
  }
}

function gfMul(a: number, b: number): number {
  let p = 0
  let x = a & 0xff
  let y = b & 0xff
  for (let i = 0; i < 8; i++) {
    if ((y & 1) !== 0) p ^= x
    const hi = (x & 0x80) !== 0
    x = (x << 1) & 0xff
    if (hi) x ^= 0x1b
    y >>= 1
  }
  return p
}

function gfPow(base: number, exp: number): number {
  let r = 1
  let b = base & 0xff
  let e = exp
  while (e > 0) {
    if ((e & 1) !== 0) r = gfMul(r, b)
    b = gfMul(b, b)
    e >>= 1
  }
  return r
}

function gfDiv(a: number, b: number): number {
  if (b === 0) throw new Error('GF(256) division by zero')
  return gfMul(a, gfPow(b, 254))
}

function shamirCommitment(secretBytes: Buffer, threshold: number, totalShares?: number): string {
  return createHash('sha256')
    .update(`openfarm.ing:shamir:v1:${threshold}:${totalShares ?? 0}:`, 'utf8')
    .update(secretBytes)
    .digest('hex')
}

export function splitHoldingRecoveryKey(secret: string, totalShares: number, threshold: number): HoldingShamirShare[] {
  if (
    !secret
    || !Number.isInteger(threshold)
    || !Number.isInteger(totalShares)
    || threshold < 2
    || totalShares < threshold
    || totalShares > MAX_SHAMIR_SHARES
  ) {
    throw new RangeError(`Shamir escrow requires non-empty secret and integer 2 <= threshold <= totalShares <= ${MAX_SHAMIR_SHARES}`)
  }
  const bytes = Buffer.from(secret, 'utf8')
  if (bytes.length > MAX_SHAMIR_SECRET_BYTES) {
    bytes.fill(0)
    throw new RangeError(`Shamir escrow secret exceeds maximum length of ${MAX_SHAMIR_SECRET_BYTES} bytes`)
  }
  const out = Array.from({ length: totalShares }, () => Buffer.alloc(bytes.length))
  const coeffs = new Uint8Array(threshold)
  const commitmentHex = shamirCommitment(bytes, threshold, totalShares)

  try {
    for (let i = 0; i < bytes.length; i++) {
      coeffs[0] = bytes[i]!
      const rnd = randomBytes(threshold - 1)
      try {
        for (let c = 1; c < threshold; c++) coeffs[c] = rnd[c - 1]!
      }
      finally {
        rnd.fill(0)
      }
      for (let s = 0; s < totalShares; s++) {
        let y = 0
        for (let c = threshold - 1; c >= 0; c--) y = gfMul(y, s + 1) ^ coeffs[c]!
        out[s]![i] = y
      }
    }
    return out.map((b, idx) => ({ id: idx + 1, threshold, totalShares, commitmentHex, dataHex: b.toString('hex') }))
  }
  finally {
    bytes.fill(0)
    coeffs.fill(0)
    for (const buf of out) buf.fill(0)
  }
}

export function combineHoldingRecoveryShares(shares: readonly HoldingShamirShare[]): string {
  if (shares.length < 2) throw new Error('At least 2 shares required')
  if (shares.length > MAX_SHAMIR_SHARES) throw new RangeError(`At most ${MAX_SHAMIR_SHARES} shares accepted`)
  const seenIds = new Set<number>()
  let requiredThreshold = 2
  let expectedHexLen = -1
  let expectedCommitment: string | null = null
  let expectedTotalShares: number | undefined
  const decoded: Array<{ id: number, bytes: Buffer }> = []

  try {
    for (const s of shares) {
      if (!Number.isInteger(s.id) || s.id < 1 || s.id > 255)
        throw new RangeError('Share IDs must be integers between 1 and 255')
      if (seenIds.has(s.id))
        throw new RangeError(`Duplicate share ID ${s.id}`)
      seenIds.add(s.id)

      if (typeof s.dataHex !== 'string' || s.dataHex.length === 0 || s.dataHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(s.dataHex))
        throw new RangeError('Share dataHex must be non-empty even-length hexadecimal')
      if (s.dataHex.length > MAX_SHAMIR_SECRET_BYTES * 2)
        throw new RangeError(`Share payload exceeds maximum ${MAX_SHAMIR_SECRET_BYTES} bytes`)
      if (expectedHexLen === -1)
        expectedHexLen = s.dataHex.length
      else if (s.dataHex.length !== expectedHexLen)
        throw new RangeError('All Shamir shares must have identical byte length')

      if (typeof s.threshold === 'number' && Number.isInteger(s.threshold) && s.threshold >= 2)
        requiredThreshold = Math.max(requiredThreshold, s.threshold)

      if (typeof s.commitmentHex === 'string' && s.commitmentHex.length > 0) {
        const cleanCommit = s.commitmentHex.trim().toLowerCase()
        if (!/^[0-9a-f]{64}$/.test(cleanCommit))
          throw new RangeError('Share commitmentHex must be a 64-character SHA-256 hex digest')
        if (expectedCommitment === null) {
          expectedCommitment = cleanCommit
          expectedTotalShares = s.totalShares
        }
        else if (expectedCommitment !== cleanCommit) {
          throw new Error('Shamir shares have conflicting integrity commitments')
        }
      }

      decoded.push({ id: s.id, bytes: Buffer.from(s.dataHex, 'hex') })
    }

    if (decoded.length < requiredThreshold)
      throw new RangeError(`Insufficient shares: received ${decoded.length}, threshold requires at least ${requiredThreshold}`)

    const len = decoded[0]!.bytes.length
    const out = Buffer.alloc(len)
    try {
      for (let idx = 0; idx < len; idx++) {
        let acc = 0
        for (let i = 0; i < decoded.length; i++) {
          const xi = decoded[i]!.id
          let basis = 1
          for (let j = 0; j < decoded.length; j++) {
            if (i === j) continue
            const xj = decoded[j]!.id
            basis = gfMul(basis, gfDiv(xj, xj ^ xi))
          }
          acc ^= gfMul(decoded[i]!.bytes[idx]!, basis)
        }
        out[idx] = acc
      }
      if (expectedCommitment !== null) {
        const computed = shamirCommitment(out, requiredThreshold, expectedTotalShares)
        if (!timingSafeEqual(Buffer.from(computed, 'utf8'), Buffer.from(expectedCommitment, 'utf8'))) {
          throw new Error('Reconstructed Shamir secret failed SHA-256 integrity commitment verification')
        }
      }
      return out.toString('utf8')
    }
    finally {
      out.fill(0)
    }
  }
  finally {
    for (const d of decoded) d.bytes.fill(0)
  }
}

function hashKt(base: Omit<HoldingKeyTransparencyEntry, 'entryHash'>): string {
  return createHash('sha256').update(JSON.stringify(base)).digest('hex')
}

export function appendHoldingKeyTransparency(input: {
  farmId: number
  deviceId: string
  publicKeyMaterial: string
  action: HoldingKeyTransparencyEntry['action']
  actor: string
}): HoldingKeyTransparencyEntry {
  const publicKeySha256 = /^[a-f0-9]{64}$/i.test(input.publicKeyMaterial.trim())
    ? input.publicKeyMaterial.trim().toLowerCase()
    : createHash('sha256').update(input.publicKeyMaterial.trim(), 'utf8').digest('hex')

  const entry = opsKvUpdate<KeyTransparencyLogState | HoldingKeyTransparencyEntry[], HoldingKeyTransparencyEntry>(
    NS_KT,
    String(input.farmId),
    (raw) => {
      const state: KeyTransparencyLogState = !raw
        ? { checkpoint: null, entries: [] }
        : Array.isArray(raw)
          ? { checkpoint: null, entries: [...raw] }
          : { checkpoint: raw.checkpoint ?? null, entries: Array.isArray(raw.entries) ? [...raw.entries] : [] }
      const list = state.entries
      const prev = list.length > 0 ? list[list.length - 1]! : null
      const prevEpoch = prev?.epoch ?? state.checkpoint?.epoch ?? 0
      const prevHash = prev?.entryHash ?? state.checkpoint?.entryHash ?? 'GENESIS'

      const base: Omit<HoldingKeyTransparencyEntry, 'entryHash'> = {
        epoch: prevEpoch + 1,
        farmId: input.farmId,
        deviceId: input.deviceId.trim(),
        publicKeySha256,
        action: input.action,
        actor: input.actor.trim(),
        recordedAt: new Date().toISOString(),
        previousEntryHash: prevHash,
      }
      const nextEntry: HoldingKeyTransparencyEntry = { ...base, entryHash: hashKt(base) }
      list.push(nextEntry)

      let nextCheckpoint = state.checkpoint
      let trimmed = list
      if (list.length > MAX_KT_ENTRIES) {
        const dropCount = list.length - MAX_KT_ENTRIES
        const lastDropped = list[dropCount - 1]!
        nextCheckpoint = { epoch: lastDropped.epoch, entryHash: lastDropped.entryHash }
        trimmed = list.slice(dropCount)
      }
      return { value: { checkpoint: nextCheckpoint, entries: trimmed }, ttlSeconds: null, result: nextEntry }
    },
  )

  recordHoldingAudit(input.farmId, {
    actor: entry.actor,
    action: `key_transparency.${entry.action}`,
    target: entry.deviceId,
    outcome: 'allow',
    metadata: { epoch: entry.epoch, keyPrefix: entry.publicKeySha256.slice(0, 16) },
  })
  return entry
}

export function verifyHoldingKeyTransparency(
  farmId: number,
  trustedAnchor?: { epoch: number, entryHash: string },
): { valid: boolean, epochCount: number, latestEpoch: number, equivocationDetected: boolean } {
  const state = loadKtState(farmId)
  const list = state.entries
  let expectedPrev = state.checkpoint?.entryHash ?? 'GENESIS'
  let expectedEpoch = (state.checkpoint?.epoch ?? 0) + 1
  let equivocationDetected = false
  let anchorVerified = !trustedAnchor

  if (trustedAnchor && state.checkpoint && state.checkpoint.epoch === trustedAnchor.epoch) {
    if (state.checkpoint.entryHash === trustedAnchor.entryHash)
      anchorVerified = true
    else
      equivocationDetected = true
  }

  for (let i = 0; i < list.length; i++) {
    const e = list[i]!
    const { entryHash, ...base } = e
    if (e.epoch !== expectedEpoch || e.previousEntryHash !== expectedPrev || hashKt(base) !== entryHash) {
      return { valid: false, epochCount: list.length, latestEpoch: list[list.length - 1]?.epoch ?? state.checkpoint?.epoch ?? 0, equivocationDetected: true }
    }
    if (trustedAnchor && e.epoch === trustedAnchor.epoch) {
      if (e.entryHash === trustedAnchor.entryHash)
        anchorVerified = true
      else
        equivocationDetected = true
    }
    expectedPrev = entryHash
    expectedEpoch++
  }

  const latestEpoch = list[list.length - 1]?.epoch ?? state.checkpoint?.epoch ?? 0
  if (trustedAnchor && !anchorVerified) {
    if (trustedAnchor.epoch > latestEpoch || trustedAnchor.epoch >= (state.checkpoint?.epoch ?? 0)) {
      equivocationDetected = true
    }
  }

  return {
    valid: !equivocationDetected && anchorVerified,
    epochCount: list.length,
    latestEpoch,
    equivocationDetected,
  }
}

export function totalKeyTransparencyEpochs(): number {
  let sum = 0
  for (const row of opsKvList<KeyTransparencyLogState | HoldingKeyTransparencyEntry[]>(NS_KT)) {
    sum += Array.isArray(row.value) ? row.value.length : (row.value?.entries?.length ?? 0)
  }
  return sum
}
