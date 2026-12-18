import { Buffer } from 'node:buffer'
import { createHash, randomBytes } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

/**
 * Holding Master-Key GF(256) Shamir Escrow & Append-Only Public-Key Transparency Log.
 */

export interface HoldingShamirShare {
  id: number
  threshold: number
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

export function splitHoldingRecoveryKey(secret: string, totalShares: number, threshold: number): HoldingShamirShare[] {
  if (threshold < 2 || totalShares < threshold || totalShares > 255 || !secret) {
    throw new RangeError('Shamir escrow requires non-empty secret and 2 <= threshold <= totalShares <= 255')
  }
  const bytes = Buffer.from(secret, 'utf8')
  const out = Array.from({ length: totalShares }, () => Buffer.alloc(bytes.length))
  const coeffs = new Uint8Array(threshold)

  for (let i = 0; i < bytes.length; i++) {
    coeffs[0] = bytes[i]!
    const rnd = randomBytes(threshold - 1)
    for (let c = 1; c < threshold; c++) coeffs[c] = rnd[c - 1]!
    for (let s = 0; s < totalShares; s++) {
      let y = 0
      for (let c = threshold - 1; c >= 0; c--) y = gfMul(y, s + 1) ^ coeffs[c]!
      out[s]![i] = y
    }
  }
  return out.map((b, idx) => ({ id: idx + 1, threshold, dataHex: b.toString('hex') }))
}

export function combineHoldingRecoveryShares(shares: readonly HoldingShamirShare[]): string {
  if (shares.length < 2) throw new Error('At least 2 shares required')
  const decoded = shares.map(s => ({ id: s.id, bytes: Buffer.from(s.dataHex, 'hex') }))
  const len = decoded[0]!.bytes.length
  const out = Buffer.alloc(len)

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
  return out.toString('utf8')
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
  const list = opsKvGet<HoldingKeyTransparencyEntry[]>(NS_KT, String(input.farmId)) ?? []
  const prev = list.length > 0 ? list[list.length - 1]! : null
  const publicKeySha256 = /^[a-f0-9]{64}$/i.test(input.publicKeyMaterial.trim())
    ? input.publicKeyMaterial.trim().toLowerCase()
    : createHash('sha256').update(input.publicKeyMaterial.trim(), 'utf8').digest('hex')

  const base: Omit<HoldingKeyTransparencyEntry, 'entryHash'> = {
    epoch: (prev?.epoch ?? 0) + 1,
    farmId: input.farmId,
    deviceId: input.deviceId.trim(),
    publicKeySha256,
    action: input.action,
    actor: input.actor.trim(),
    recordedAt: new Date().toISOString(),
    previousEntryHash: prev?.entryHash ?? 'GENESIS',
  }
  const entry: HoldingKeyTransparencyEntry = { ...base, entryHash: hashKt(base) }
  list.push(entry)
  opsKvSet(NS_KT, String(input.farmId), list.slice(-250), null)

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
  const list = opsKvGet<HoldingKeyTransparencyEntry[]>(NS_KT, String(farmId)) ?? []
  let expectedPrev = 'GENESIS'
  let equivocationDetected = false

  for (let i = 0; i < list.length; i++) {
    const e = list[i]!
    const { entryHash, ...base } = e
    if (e.epoch !== i + 1 || e.previousEntryHash !== expectedPrev || hashKt(base) !== entryHash) {
      return { valid: false, epochCount: list.length, latestEpoch: list[list.length - 1]?.epoch ?? 0, equivocationDetected: true }
    }
    if (trustedAnchor && e.epoch === trustedAnchor.epoch && e.entryHash !== trustedAnchor.entryHash) {
      equivocationDetected = true
    }
    expectedPrev = entryHash
  }
  return {
    valid: !equivocationDetected,
    epochCount: list.length,
    latestEpoch: list[list.length - 1]?.epoch ?? 0,
    equivocationDetected,
  }
}

export function totalKeyTransparencyEpochs(): number {
  let sum = 0
  for (const row of opsKvList<HoldingKeyTransparencyEntry[]>(NS_KT)) {
    sum += row.value.length
  }
  return sum
}
