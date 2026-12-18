import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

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

function deriveHoldingKek(farmId: number, kekId: string): Buffer {
  const root = process.env.APP_KEY || 'openfarming-dev-envelope-kek'
  return createHash('sha256').update(`openfarm.ing:kek:${root}:farm:${farmId}:${kekId}`, 'utf8').digest()
}

export function sealHoldingEvidenceEnvelope(input: {
  farmId: number
  plaintext: string
  kekId?: string
  resourceLabel?: string
  actor?: string
}): HoldingEnvelopeCiphertext {
  const kekId = input.kekId ?? 'kek-v1'
  const aad = `farm:${input.farmId}:${input.resourceLabel ?? 'evidence'}`
  const kek = deriveHoldingKek(input.farmId, kekId)
  const dek = randomBytes(32)

  try {
    const wrapIv = randomBytes(12)
    const wrapCipher = createCipheriv('aes-256-gcm', kek, wrapIv)
    wrapCipher.setAAD(Buffer.from(`wrap:${kekId}:${aad}`, 'utf8'))
    const wrappedDek = Buffer.concat([wrapCipher.update(dek), wrapCipher.final()])
    const wrappedDekTag = wrapCipher.getAuthTag()

    const payloadIv = randomBytes(12)
    const payloadCipher = createCipheriv('aes-256-gcm', dek, payloadIv)
    payloadCipher.setAAD(Buffer.from(aad, 'utf8'))
    const ciphertext = Buffer.concat([payloadCipher.update(Buffer.from(input.plaintext, 'utf8')), payloadCipher.final()])
    const payloadTag = payloadCipher.getAuthTag()

    recordHoldingAudit(input.farmId, {
      actor: input.actor ?? 'holding-kms',
      action: 'security.envelope.seal',
      target: input.resourceLabel ?? 'evidence',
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
    dek.fill(0)
  }
}

export function openHoldingEvidenceEnvelope(envelope: HoldingEnvelopeCiphertext): string {
  const kek = deriveHoldingKek(envelope.farmId, envelope.kekId)
  const unwrapDecipher = createDecipheriv('aes-256-gcm', kek, Buffer.from(envelope.wrappedDekIvHex, 'hex'))
  unwrapDecipher.setAAD(Buffer.from(`wrap:${envelope.kekId}:${envelope.aad}`, 'utf8'))
  unwrapDecipher.setAuthTag(Buffer.from(envelope.wrappedDekTagHex, 'hex'))
  const dek = Buffer.concat([
    unwrapDecipher.update(Buffer.from(envelope.wrappedDekHex, 'hex')),
    unwrapDecipher.final(),
  ])

  try {
    const decipher = createDecipheriv('aes-256-gcm', dek, Buffer.from(envelope.payloadIvHex, 'hex'))
    decipher.setAAD(Buffer.from(envelope.aad, 'utf8'))
    decipher.setAuthTag(Buffer.from(envelope.payloadTagHex, 'hex'))
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertextBase64, 'base64')),
      decipher.final(),
    ]).toString('utf8')
  }
  finally {
    dek.fill(0)
  }
}

function getOrCreateReceiptKeyPair(farmId: number): StoredReceiptKeyPair {
  const existing = opsKvGet<StoredReceiptKeyPair>(NS_RECEIPT_KEY, `farm:${farmId}`)
  if (existing?.publicKeyPem && existing?.privateKeyPem) return existing
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const created: StoredReceiptKeyPair = {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  opsKvSet(NS_RECEIPT_KEY, `farm:${farmId}`, created)
  return created
}

function canonicalReceipt(r: Omit<HoldingSignedReceipt, 'signatureHex' | 'publicKeyPem'>): Buffer {
  return Buffer.from(
    `openfarm.ing:receipt:v1:${r.farmId}:${r.receiptId}:${r.actor}:${r.action}:${r.target}:${r.payloadSha256}:${r.issuedAt}:${r.previousReceiptHash}`,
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
  const kp = getOrCreateReceiptKeyPair(input.farmId)
  const previousReceiptHash = opsKvGet<string>(NS_RECEIPT_LAST, `farm:${input.farmId}`) ?? 'GENESIS'
  const base: Omit<HoldingSignedReceipt, 'signatureHex' | 'publicKeyPem'> = {
    version: '1.0',
    farmId: input.farmId,
    receiptId: `ofr_${randomUUID().slice(0, 12)}`,
    actor: input.actor.trim(),
    action: input.action.trim(),
    target: input.target.trim(),
    payloadSha256: createHash('sha256').update(input.payload, 'utf8').digest('hex'),
    issuedAt: new Date().toISOString(),
    previousReceiptHash,
  }
  const signatureHex = sign(null, canonicalReceipt(base), kp.privateKeyPem).toString('hex')
  const nextChainHash = createHash('sha256').update(`${previousReceiptHash}:${signatureHex}`, 'utf8').digest('hex')
  opsKvSet(NS_RECEIPT_LAST, `farm:${input.farmId}`, nextChainHash)

  recordHoldingAudit(input.farmId, {
    actor: base.actor,
    action: 'security.receipt.issue',
    target: `${base.action}:${base.target}`,
    outcome: 'allow',
    metadata: { receiptId: base.receiptId },
  })

  return {
    ...base,
    signatureHex,
    publicKeyPem: kp.publicKeyPem,
  }
}

export function verifyHoldingSignedReceipt(
  receipt: HoldingSignedReceipt,
  expectedPayload?: string,
): { valid: boolean, reason?: string } {
  if (expectedPayload !== undefined) {
    const actual = createHash('sha256').update(expectedPayload, 'utf8').digest('hex')
    if (actual !== receipt.payloadSha256) {
      return { valid: false, reason: 'Payload SHA-256 mismatch against receipt commitment' }
    }
  }
  try {
    const { signatureHex, publicKeyPem, ...base } = receipt
    const ok = verify(null, canonicalReceipt(base), publicKeyPem, Buffer.from(signatureHex, 'hex'))
    return ok ? { valid: true } : { valid: false, reason: 'Ed25519 receipt signature invalid' }
  }
  catch {
    return { valid: false, reason: 'Malformed receipt public key or signature' }
  }
}
