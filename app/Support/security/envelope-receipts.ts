import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, generateKeyPairSync, randomBytes, randomUUID, sign, timingSafeEqual, verify } from 'node:crypto'
import { opsKvGet, opsKvSet, opsKvSetIfAbsent, opsKvTransaction } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'
import { openPrivateKeyPem, requireAppKeyMaterial, sealPrivateKeyPem } from './key-material'

/**
 * Holding-Scoped AES-256-GCM Envelope Encryption (KEK / DEK Separation) &
 * Ed25519 Non-Repudiation Action Receipts.
 */

export interface HoldingEnvelopeCiphertext {
  version: '1.0'
  farmId: number
  kekId: string
  wrappedDekIvHex: string
  wrappedDekTagHex: string
  wrappedDekHex: string
  payloadIvHex: string
  payloadTagHex: string
  ciphertextBase64: string
  aad: string
}

export interface HoldingSignedReceipt {
  version: '1.0'
  farmId: number
  receiptId: string
  actor: string
  action: string
  target: string
  payloadSha256: string
  issuedAt: string
  previousReceiptHash: string
  signatureHex: string
  publicKeyPem: string
}

interface StoredReceiptKeyPair {
  publicKeyPem: string
  privateKeyPem: string
}

const NS_RECEIPT_KEY = 'holding_receipt_keypair'
const NS_RECEIPT_LAST = 'holding_receipt_last_hash'
const GCM_AUTH_TAG_LEN = 16
const GCM_IV_LEN = 12
const DEK_LEN = 32
export const MAX_PLAINTEXT_BYTES = 256 * 1024 // 256 KiB
const MAX_CIPHERTEXT_B64_CHARS = Math.ceil((MAX_PLAINTEXT_BYTES / 3) * 4) + 64
export const MAX_RECEIPT_PAYLOAD_BYTES = 256 * 1024
const KEK_ID_RE = /^[a-zA-Z0-9._:-]{1,64}$/
const CANONICAL_B64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
const ED25519_SIG_HEX_RE = /^[0-9a-f]{128}$/i

function parseExactHex(hex: string, bytes: number, label: string): Buffer {
  if (typeof hex !== 'string' || hex.length !== bytes * 2 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new RangeError(`${label} must be exactly ${bytes * 2} hex characters (${bytes} bytes)`)
  }
  return Buffer.from(hex, 'hex')
}

function deriveHoldingKek(farmId: number, kekId: string): Buffer {
  if (!Number.isSafeInteger(farmId) || farmId <= 0) {
    throw new RangeError('farmId must be a positive safe integer')
  }
  const cleanKekId = typeof kekId === 'string' ? kekId.trim() : ''
  if (!KEK_ID_RE.test(cleanKekId)) {
    throw new RangeError('kekId must match /^[a-zA-Z0-9._:-]{1,64}$/')
  }
  return requireAppKeyMaterial(`envelope-kek:farm:${farmId}:${cleanKekId}`)
}

function canonicalWrapAad(kekId: string, aad: string): Buffer {
  return Buffer.from(JSON.stringify(['openfarm.ing:wrap:v1', kekId, aad]), 'utf8')
}

export function sealHoldingEvidenceEnvelope(input: {
  farmId: number
  plaintext: string
  kekId?: string
  resourceLabel?: string
  actor?: string
}): HoldingEnvelopeCiphertext {
  const plaintextBuf = Buffer.from(String(input.plaintext ?? ''), 'utf8')
  if (plaintextBuf.length > MAX_PLAINTEXT_BYTES) {
    throw new RangeError(`Envelope plaintext exceeds maximum ${MAX_PLAINTEXT_BYTES} bytes`)
  }
  const kekId = String(input.kekId ?? 'kek-v1').trim() || 'kek-v1'
  const label = String(input.resourceLabel ?? 'evidence').trim().slice(0, 120) || 'evidence'
  const aad = `farm:${input.farmId}:${label}`
  const kek = deriveHoldingKek(input.farmId, kekId)
  const dek = randomBytes(DEK_LEN)

  try {
    const wrapIv = randomBytes(GCM_IV_LEN)
    const wrapCipher = createCipheriv('aes-256-gcm', kek, wrapIv, { authTagLength: GCM_AUTH_TAG_LEN })
    wrapCipher.setAAD(canonicalWrapAad(kekId, aad))
    const wrappedDek = Buffer.concat([wrapCipher.update(dek), wrapCipher.final()])
    const wrappedDekTag = wrapCipher.getAuthTag()

    const payloadIv = randomBytes(GCM_IV_LEN)
    const payloadCipher = createCipheriv('aes-256-gcm', dek, payloadIv, { authTagLength: GCM_AUTH_TAG_LEN })
    payloadCipher.setAAD(Buffer.from(aad, 'utf8'))
    const ciphertext = Buffer.concat([payloadCipher.update(plaintextBuf), payloadCipher.final()])
    const payloadTag = payloadCipher.getAuthTag()

    recordHoldingAudit(input.farmId, {
      actor: input.actor ?? 'holding-kms',
      action: 'security.envelope.seal',
      target: label,
      outcome: 'allow',
      metadata: { kekId, ciphertextBytes: ciphertext.length },
    })

    return {
      version: '1.0',
      farmId: input.farmId,
      kekId,
      wrappedDekIvHex: wrapIv.toString('hex'),
      wrappedDekTagHex: wrappedDekTag.toString('hex'),
      wrappedDekHex: wrappedDek.toString('hex'),
      payloadIvHex: payloadIv.toString('hex'),
      payloadTagHex: payloadTag.toString('hex'),
      ciphertextBase64: ciphertext.toString('base64'),
      aad,
    }
  }
  finally {
    kek.fill(0)
    dek.fill(0)
  }
}

export function openHoldingEvidenceEnvelope(
  envelope: HoldingEnvelopeCiphertext,
  options?: { expectedFarmId?: number, actor?: string },
): string {
  if (!envelope || typeof envelope !== 'object') {
    throw new RangeError('Envelope must be an object')
  }
  if (envelope.version !== '1.0') {
    throw new Error('Unsupported envelope version')
  }
  if (options?.expectedFarmId !== undefined && envelope.farmId !== options.expectedFarmId) {
    throw new Error('Envelope farmId mismatch')
  }
  const expectedPrefix = `farm:${envelope.farmId}:`
  if (typeof envelope.aad !== 'string' || !envelope.aad.startsWith(expectedPrefix)) {
    throw new Error('Envelope AAD is missing required holding scope prefix')
  }
  if (
    typeof envelope.ciphertextBase64 !== 'string'
    || envelope.ciphertextBase64.length > MAX_CIPHERTEXT_B64_CHARS
    || !CANONICAL_B64_RE.test(envelope.ciphertextBase64)
  ) {
    throw new RangeError('Envelope ciphertextBase64 must be a bounded canonical base64 string (<= 256 KiB)')
  }
  const ciphertextBuf = Buffer.from(envelope.ciphertextBase64, 'base64')
  if (ciphertextBuf.length > MAX_PLAINTEXT_BYTES || ciphertextBuf.toString('base64') !== envelope.ciphertextBase64) {
    throw new RangeError('Envelope ciphertextBase64 failed canonical base64 or size bounds check')
  }

  const wrapIv = parseExactHex(envelope.wrappedDekIvHex, GCM_IV_LEN, 'wrappedDekIvHex')
  const wrapTag = parseExactHex(envelope.wrappedDekTagHex, GCM_AUTH_TAG_LEN, 'wrappedDekTagHex')
  const wrappedDek = parseExactHex(envelope.wrappedDekHex, DEK_LEN, 'wrappedDekHex')
  const payloadIv = parseExactHex(envelope.payloadIvHex, GCM_IV_LEN, 'payloadIvHex')
  const payloadTag = parseExactHex(envelope.payloadTagHex, GCM_AUTH_TAG_LEN, 'payloadTagHex')

  const kek = deriveHoldingKek(envelope.farmId, envelope.kekId)
  let dek: Buffer = Buffer.alloc(0)
  try {
    const unwrapDecipher = createDecipheriv('aes-256-gcm', kek, wrapIv, { authTagLength: GCM_AUTH_TAG_LEN })
    unwrapDecipher.setAAD(canonicalWrapAad(envelope.kekId, envelope.aad))
    unwrapDecipher.setAuthTag(wrapTag)
    dek = Buffer.concat([
      unwrapDecipher.update(wrappedDek),
      unwrapDecipher.final(),
    ])
    if (dek.length !== DEK_LEN) {
      throw new Error('Unwrapped DEK length mismatch')
    }

    const decipher = createDecipheriv('aes-256-gcm', dek, payloadIv, { authTagLength: GCM_AUTH_TAG_LEN })
    decipher.setAAD(Buffer.from(envelope.aad, 'utf8'))
    decipher.setAuthTag(payloadTag)
    const plaintext = Buffer.concat([
      decipher.update(ciphertextBuf),
      decipher.final(),
    ]).toString('utf8')

    recordHoldingAudit(envelope.farmId, {
      actor: options?.actor ?? 'holding-kms',
      action: 'security.envelope.open',
      target: envelope.aad.slice(expectedPrefix.length) || 'evidence',
      outcome: 'allow',
      metadata: { kekId: envelope.kekId },
    })

    return plaintext
  }
  finally {
    kek.fill(0)
    dek.fill(0)
  }
}

function getOrCreateReceiptKeyPair(farmId: number): StoredReceiptKeyPair {
  const key = `farm:${farmId}`
  const existing = opsKvGet<StoredReceiptKeyPair>(NS_RECEIPT_KEY, key)
  if (existing?.publicKeyPem && existing?.privateKeyPem) {
    return {
      publicKeyPem: existing.publicKeyPem,
      privateKeyPem: openPrivateKeyPem(NS_RECEIPT_KEY, farmId, existing.privateKeyPem),
    }
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const inserted = opsKvSetIfAbsent(NS_RECEIPT_KEY, key, {
    publicKeyPem: pubPem,
    privateKeyPem: sealPrivateKeyPem(NS_RECEIPT_KEY, farmId, privPem),
  })
  if (!inserted) {
    const winner = opsKvGet<StoredReceiptKeyPair>(NS_RECEIPT_KEY, key)
    if (winner?.publicKeyPem && winner?.privateKeyPem) {
      return {
        publicKeyPem: winner.publicKeyPem,
        privateKeyPem: openPrivateKeyPem(NS_RECEIPT_KEY, farmId, winner.privateKeyPem),
      }
    }
  }
  return { publicKeyPem: pubPem, privateKeyPem: privPem }
}

export function getHoldingReceiptPublicKey(farmId: number): string | null {
  const existing = opsKvGet<StoredReceiptKeyPair>(NS_RECEIPT_KEY, `farm:${farmId}`)
  return existing?.publicKeyPem ?? null
}

function canonicalReceipt(r: Omit<HoldingSignedReceipt, 'signatureHex' | 'publicKeyPem'>): Buffer {
  return Buffer.from(
    JSON.stringify([
      'openfarm.ing:receipt:v1',
      r.version,
      r.farmId,
      r.receiptId,
      r.actor,
      r.action,
      r.target,
      r.payloadSha256.toLowerCase(),
      r.issuedAt,
      r.previousReceiptHash,
    ]),
    'utf8',
  )
}

export function issueHoldingSignedReceipt(input: {
  farmId: number
  actor: string
  action: string
  target: string
  payload: string
}): HoldingSignedReceipt {
  const payloadStr = String(input.payload ?? '')
  if (Buffer.byteLength(payloadStr, 'utf8') > MAX_RECEIPT_PAYLOAD_BYTES) {
    throw new RangeError(`Receipt payload exceeds maximum ${MAX_RECEIPT_PAYLOAD_BYTES} bytes`)
  }
  const kp = getOrCreateReceiptKeyPair(input.farmId)
  const receipt = opsKvTransaction(() => {
    const previousReceiptHash = opsKvGet<string>(NS_RECEIPT_LAST, `farm:${input.farmId}`) ?? 'GENESIS'
    const base: Omit<HoldingSignedReceipt, 'signatureHex' | 'publicKeyPem'> = {
      version: '1.0',
      farmId: input.farmId,
      receiptId: `ofr_${randomUUID().slice(0, 12)}`,
      actor: input.actor.trim().slice(0, 120),
      action: input.action.trim().slice(0, 80),
      target: input.target.trim().slice(0, 120),
      payloadSha256: createHash('sha256').update(payloadStr, 'utf8').digest('hex'),
      issuedAt: new Date().toISOString(),
      previousReceiptHash,
    }
    const signatureHex = sign(null, canonicalReceipt(base), kp.privateKeyPem).toString('hex')
    const nextChainHash = createHash('sha256').update(JSON.stringify([previousReceiptHash, signatureHex]), 'utf8').digest('hex')
    opsKvSet(NS_RECEIPT_LAST, `farm:${input.farmId}`, nextChainHash)
    return {
      ...base,
      signatureHex,
      publicKeyPem: kp.publicKeyPem,
    }
  })

  recordHoldingAudit(input.farmId, {
    actor: receipt.actor,
    action: 'security.receipt.issue',
    target: `${receipt.action}:${receipt.target}`,
    outcome: 'allow',
    metadata: { receiptId: receipt.receiptId },
  })

  return receipt
}

export function verifyHoldingSignedReceipt(
  receipt: HoldingSignedReceipt,
  expectedPayload?: string,
  options?: { expectedFarmId?: number, trustedPublicKeyPem?: string },
): { valid: boolean, payloadChecked?: boolean, reason?: string } {
  if (!receipt || typeof receipt !== 'object') {
    return { valid: false, reason: 'Malformed receipt object' }
  }
  if (receipt.version !== '1.0') {
    return { valid: false, reason: 'Unsupported receipt version' }
  }
  if (!Number.isSafeInteger(receipt.farmId) || receipt.farmId <= 0) {
    return { valid: false, reason: 'Invalid receipt farmId' }
  }
  if (options?.expectedFarmId !== undefined && receipt.farmId !== options.expectedFarmId) {
    return { valid: false, reason: 'Receipt farmId does not match active holding' }
  }
  if (typeof receipt.payloadSha256 !== 'string' || !SHA256_HEX_RE.test(receipt.payloadSha256)) {
    return { valid: false, reason: 'Malformed receipt payloadSha256' }
  }
  if (typeof receipt.signatureHex !== 'string' || !ED25519_SIG_HEX_RE.test(receipt.signatureHex)) {
    return { valid: false, reason: 'Malformed Ed25519 receipt signature hex' }
  }

  if (expectedPayload !== undefined) {
    const actualBuf = createHash('sha256').update(expectedPayload, 'utf8').digest()
    const committedBuf = Buffer.from(receipt.payloadSha256, 'hex')
    if (actualBuf.length !== committedBuf.length || !timingSafeEqual(actualBuf, committedBuf)) {
      return { valid: false, reason: 'Payload SHA-256 mismatch against receipt commitment' }
    }
  }

  // Always prefer server-side holding public key over caller-supplied publicKeyPem
  const trustedPub = options?.trustedPublicKeyPem ?? getHoldingReceiptPublicKey(receipt.farmId)
  if (!trustedPub) {
    return { valid: false, reason: 'No server-trusted receipt verification key registered for this holding' }
  }

  try {
    const { signatureHex, publicKeyPem: _ignoredCallerKey, ...base } = receipt
    const ok = verify(null, canonicalReceipt(base), trustedPub, Buffer.from(signatureHex, 'hex'))
    // Without the payload the signature is checked, but not what was signed for.
    return ok ? { valid: true, payloadChecked: expectedPayload !== undefined } : { valid: false, reason: 'Ed25519 receipt signature invalid' }
  }
  catch {
    return { valid: false, reason: 'Malformed receipt public key or signature' }
  }
}
