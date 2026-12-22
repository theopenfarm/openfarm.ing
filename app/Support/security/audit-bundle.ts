import { Buffer } from 'node:buffer'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, timingSafeEqual, verify } from 'node:crypto'
import { isProductionEnv } from './key-material'
import { canonicalJson } from './privacy'
import { pemFromEnv } from './pem-env'

/**
 * Signed Multi-Artifact Regulator & Insurer Audit Bundle Packer.
 *
 * Packs GAP sustainability CSV, PflSchG §11 Spray Journal, applied nutrients,
 * Insurer Risk Certificate, and security hash-chain summary into one
 * tamper-evident Ed25519-signed bundle with per-file SHA-256 checksums.
 */

export interface BundleArtifact {
  filename: string
  contentType: string
  content: string
}

export interface SignedComplianceBundle {
  version: 1
  bundleId: string
  holdingName: string
  createdAt: string
  manifest: Array<{
    filename: string
    contentType: string
    bytes: number
    sha256: string
  }>
  rootSha256: string
  publicKeyPem: string
  signatureBase64: string
  artifacts: BundleArtifact[]
}

let cachedKeyPair: { publicKey: string, privateKey: string } | null = null

function safeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length)
    return false
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function signingKeys(): { publicKey: string, privateKey: string } {
  const envPriv = pemFromEnv('OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM')
  if (envPriv) {
    const privObj = createPrivateKey(envPriv)
    const pubPem = createPublicKey(privObj).export({ type: 'spki', format: 'pem' }).toString()
    return { publicKey: pubPem, privateKey: envPriv }
  }
  if (isProductionEnv()) {
    throw new Error('OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM is required in production.')
  }
  if (!cachedKeyPair) {
    cachedKeyPair = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
  }
  return cachedKeyPair
}

export function auditBundleSigningPublicKeyPem(): string {
  return signingKeys().publicKey
}

export function buildSignedComplianceBundle(input: {
  bundleId: string
  holdingName: string
  artifacts: readonly BundleArtifact[]
  now?: Date
}): SignedComplianceBundle {
  const now = input.now ?? new Date()
  const keys = signingKeys()
  const manifest = input.artifacts.map((art) => {
    const buf = Buffer.from(art.content, 'utf8')
    return {
      filename: art.filename,
      contentType: art.contentType,
      bytes: buf.byteLength,
      sha256: createHash('sha256').update(buf).digest('hex'),
    }
  })

  const rootSha256 = createHash('sha256').update(canonicalJson({
    version: 1,
    bundleId: input.bundleId,
    holdingName: input.holdingName,
    createdAt: now.toISOString(),
    manifest,
  }), 'utf8').digest('hex')

  const signatureBase64 = sign(null, Buffer.from(`openfarm.ing:compliance-bundle:v1:${rootSha256}`, 'utf8'), keys.privateKey).toString('base64')

  return {
    version: 1,
    bundleId: input.bundleId,
    holdingName: input.holdingName,
    createdAt: now.toISOString(),
    manifest,
    rootSha256,
    publicKeyPem: keys.publicKey,
    signatureBase64,
    artifacts: [...input.artifacts],
  }
}

export function verifySignedComplianceBundle(
  bundle: SignedComplianceBundle,
  trustedPublicKeyPem?: string,
): { valid: boolean, reason?: string } {
  if (bundle.manifest.length !== bundle.artifacts.length)
    return { valid: false, reason: 'Artifact count does not match manifest.' }

  for (let i = 0; i < bundle.manifest.length; i++) {
    const entry = bundle.manifest[i]!
    const art = bundle.artifacts[i]!
    if (art.filename !== entry.filename)
      return { valid: false, reason: `Artifact filename "${art.filename}" does not match manifest entry "${entry.filename}".` }
    if (art.contentType !== entry.contentType)
      return { valid: false, reason: `Artifact "${art.filename}" contentType does not match manifest.` }
    const buf = Buffer.from(art.content, 'utf8')
    if (buf.byteLength !== entry.bytes)
      return { valid: false, reason: `Artifact "${art.filename}" byte length mismatch.` }
    const actualSha = createHash('sha256').update(buf).digest('hex')
    if (!safeHexEqual(actualSha, entry.sha256))
      return { valid: false, reason: `Artifact "${art.filename}" SHA-256 mismatch.` }
  }

  const expectedRoot = createHash('sha256').update(canonicalJson({
    version: bundle.version,
    bundleId: bundle.bundleId,
    holdingName: bundle.holdingName,
    createdAt: bundle.createdAt,
    manifest: bundle.manifest,
  }), 'utf8').digest('hex')

  if (!safeHexEqual(expectedRoot, bundle.rootSha256))
    return { valid: false, reason: 'Bundle root SHA-256 mismatch.' }

  let pinnedPub = trustedPublicKeyPem?.trim() || pemFromEnv('OPENFARM_AUDIT_SIGNING_PUBLIC_KEY_PEM')
  if (!pinnedPub) {
    try {
      pinnedPub = auditBundleSigningPublicKeyPem().trim()
    }
    catch {
      return { valid: false, reason: 'No trusted audit signing public key configured.' }
    }
  }
  if (!safeHexEqual(bundle.publicKeyPem.trim(), pinnedPub))
    return { valid: false, reason: 'Bundle public key does not match trusted authority key.' }

  try {
    const sigOk = verify(
      null,
      Buffer.from(`openfarm.ing:compliance-bundle:v1:${bundle.rootSha256}`, 'utf8'),
      pinnedPub,
      Buffer.from(bundle.signatureBase64, 'base64'),
    )
    return sigOk ? { valid: true } : { valid: false, reason: 'Ed25519 signature invalid.' }
  }
  catch {
    return { valid: false, reason: 'Invalid Ed25519 public key or signature encoding.' }
  }
}
