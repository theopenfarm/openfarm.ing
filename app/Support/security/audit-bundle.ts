import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { canonicalJson } from './privacy'

/**
 * Signed Multi-Artifact Regulator & Insurer Audit Bundle Packer.
 *
 * Packs GAP sustainability CSV, PflSchG §11 Spray Journal, Stoffstrombilanz,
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

function signingKeys(): { publicKey: string, privateKey: string } {
  if (!cachedKeyPair) {
    cachedKeyPair = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
  }
  return cachedKeyPair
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

  const signatureBase64 = sign(null, Buffer.from(rootSha256, 'utf8'), keys.privateKey).toString('base64')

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

export function verifySignedComplianceBundle(bundle: SignedComplianceBundle): { valid: boolean, reason?: string } {
  if (bundle.manifest.length !== bundle.artifacts.length)
    return { valid: false, reason: 'Artifact count does not match manifest.' }

  for (let i = 0; i < bundle.manifest.length; i++) {
    const entry = bundle.manifest[i]!
    const art = bundle.artifacts[i]!
    const actualSha = createHash('sha256').update(Buffer.from(art.content, 'utf8')).digest('hex')
    if (actualSha !== entry.sha256)
      return { valid: false, reason: `Artifact "${art.filename}" SHA-256 mismatch.` }
  }

  const expectedRoot = createHash('sha256').update(canonicalJson({
    version: bundle.version,
    bundleId: bundle.bundleId,
    holdingName: bundle.holdingName,
    createdAt: bundle.createdAt,
    manifest: bundle.manifest,
  }), 'utf8').digest('hex')

  if (expectedRoot !== bundle.rootSha256)
    return { valid: false, reason: 'Bundle root SHA-256 mismatch.' }

  const sigOk = verify(
    null,
    Buffer.from(bundle.rootSha256, 'utf8'),
    bundle.publicKeyPem,
    Buffer.from(bundle.signatureBase64, 'base64'),
  )
  return sigOk ? { valid: true } : { valid: false, reason: 'Ed25519 signature invalid.' }
}
