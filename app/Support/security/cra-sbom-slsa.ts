import { Buffer } from 'node:buffer'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { opsKvGet, opsKvSetIfAbsent } from '../sqlite-kv'
import { openPrivateKeyPem, sealPrivateKeyPem } from './key-material'

/**
 * EU Cyber Resilience Act (CRA) CycloneDX v1.5 SBOM Builder &
 * Ed25519 in-toto / SLSA v1.0 Build Provenance Attestations (DSSE PAE v1).
 */

export interface CycloneDxComponent {
  type: 'library'
  name: string
  version: string
  purl: string
}

export interface HoldingSbomDocument {
  bomFormat: 'CycloneDX'
  specVersion: '1.5'
  serialNumber: string
  version: 1
  metadata: {
    timestamp: string
    component: { type: 'application', name: string, version: string }
  }
  components: CycloneDxComponent[]
  digestSha256: string
}

const MAX_SLSA_ARTIFACT_BYTES = 2 * 1024 * 1024 // 2 MiB
const NS_SLSA_KEY = 'platform_slsa_keypair'
const IN_TOTO_PAYLOAD_TYPE = 'application/vnd.in-toto+json'

let cachedSbom: { rootDir: string, doc: HoldingSbomDocument, expiresAtMs: number } | null = null

export function buildProjectCycloneDxSbom(rootDir = process.cwd()): HoldingSbomDocument {
  const nowMs = Date.now()
  if (cachedSbom && cachedSbom.rootDir === rootDir && cachedSbom.expiresAtMs > nowMs) {
    return cachedSbom.doc
  }

  let pkg: { name?: string, version?: string, dependencies?: Record<string, string> } = {}
  try {
    pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
  }
  catch {}

  const deps = pkg.dependencies ?? {}
  const components: CycloneDxComponent[] = Object.keys(deps)
    .sort()
    .map((name) => {
      const ver = String(deps[name] ?? '0.0.0').replace(/^[\^~>=<=\s]+/, '') || '0.0.0'
      const purlName = name.startsWith('@') ? name.replace('@', '%40') : name
      return { type: 'library', name, version: ver, purl: `pkg:npm/${purlName}@${encodeURIComponent(ver)}` }
    })

  const digestSha256 = createHash('sha256').update(JSON.stringify(components)).digest('hex')
  const doc: HoldingSbomDocument = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date(nowMs).toISOString(),
      component: {
        type: 'application',
        name: pkg.name ?? 'openfarm.ing',
        version: pkg.version ?? '1.0.0',
      },
    },
    components,
    digestSha256,
  }
  cachedSbom = { rootDir, doc, expiresAtMs: nowMs + 300_000 }
  return doc
}

function slsaKeys(farmId = 0): { publicKeyPem: string, privateKeyPem: string } {
  const envPriv = String(process.env.SLSA_SIGNING_PRIVATE_KEY_PEM ?? '').trim()
  if (farmId === 0 && envPriv) {
    const privKey = createPrivateKey(envPriv.replace(/\\n/g, '\n'))
    const pubKey = createPublicKey(privKey)
    return {
      privateKeyPem: privKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: pubKey.export({ type: 'spki', format: 'pem' }).toString(),
    }
  }

  const kvKey = farmId > 0 ? `farm:${farmId}` : 'platform:default'
  const stored = opsKvGet<{ publicKeyPem: string, privateKeyPem: string }>(NS_SLSA_KEY, kvKey)
  if (stored?.publicKeyPem && stored?.privateKeyPem) {
    return {
      publicKeyPem: stored.publicKeyPem,
      privateKeyPem: openPrivateKeyPem(NS_SLSA_KEY, farmId, stored.privateKeyPem),
    }
  }

  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const inserted = opsKvSetIfAbsent(NS_SLSA_KEY, kvKey, {
    publicKeyPem: pubPem,
    privateKeyPem: sealPrivateKeyPem(NS_SLSA_KEY, farmId, privPem),
  })
  if (!inserted) {
    const winner = opsKvGet<{ publicKeyPem: string, privateKeyPem: string }>(NS_SLSA_KEY, kvKey)
    if (winner?.publicKeyPem && winner?.privateKeyPem) {
      return {
        publicKeyPem: winner.publicKeyPem,
        privateKeyPem: openPrivateKeyPem(NS_SLSA_KEY, farmId, winner.privateKeyPem),
      }
    }
  }
  return { publicKeyPem: pubPem, privateKeyPem: privPem }
}

/**
 * Standard DSSE v1 Pre-Authentication Encoding (PAE) over raw decoded payload bytes.
 * `DSSEv1 SP LEN(type) SP type SP LEN(body) SP body`
 */
function buildDssePae(payloadType: string, payloadBytes: Buffer): Buffer {
  const header = `DSSEv1 ${Buffer.byteLength(payloadType, 'utf8')} ${payloadType} ${payloadBytes.length} `
  return Buffer.concat([Buffer.from(header, 'utf8'), payloadBytes])
}

export function attestArtifactSlsa(input: {
  artifactName: string
  artifactContent: string | Uint8Array
  gitCommitSha: string
  builderId?: string
  farmId?: number
}): {
  payloadType: 'application/vnd.in-toto+json'
  payloadBase64: string
  signatureBase64: string
  subjectSha256: string
  publicKeyPem: string
} {
  const contentBytes = typeof input.artifactContent === 'string'
    ? Buffer.from(input.artifactContent, 'utf8')
    : Buffer.from(input.artifactContent)
  if (contentBytes.length > MAX_SLSA_ARTIFACT_BYTES) {
    throw new RangeError(`SLSA artifact exceeds maximum ${MAX_SLSA_ARTIFACT_BYTES} bytes`)
  }
  const scopeFarmId = input.farmId && Number.isSafeInteger(input.farmId) && input.farmId > 0 ? input.farmId : 0
  const keys = slsaKeys(scopeFarmId)
  const subjectSha256 = createHash('sha256').update(contentBytes).digest('hex')
  const defaultBuilder = scopeFarmId > 0
    ? `https://openfarm.ing/holdings/${scopeFarmId}/slsa/v1`
    : 'https://github.com/theopenfarm/openfarm.ing/actions'
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: String(input.artifactName ?? 'artifact').slice(0, 255), digest: { sha256: subjectSha256 } }],
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        buildType: 'https://openfarm.ing/slsa/v1',
        externalParameters: { gitCommitSha: String(input.gitCommitSha ?? 'main').slice(0, 64) },
      },
      runDetails: {
        builder: { id: input.builderId ?? defaultBuilder },
        metadata: { finishedOn: new Date().toISOString() },
      },
    },
  }
  const statementBytes = Buffer.from(JSON.stringify(statement), 'utf8')
  const payloadBase64 = statementBytes.toString('base64')
  const pae = buildDssePae(IN_TOTO_PAYLOAD_TYPE, statementBytes)
  const signatureBase64 = sign(null, pae, keys.privateKeyPem).toString('base64')
  return {
    payloadType: IN_TOTO_PAYLOAD_TYPE,
    payloadBase64,
    signatureBase64,
    subjectSha256,
    publicKeyPem: keys.publicKeyPem,
  }
}

export function verifyArtifactSlsa(input: {
  payloadBase64: string
  signatureBase64: string
  publicKeyPem?: string
  farmId?: number
  expectedContent?: string | Uint8Array
}): { valid: boolean, subjectSha256?: string, reason?: string } {
  if (typeof input.payloadBase64 !== 'string' || !input.payloadBase64 || typeof input.signatureBase64 !== 'string' || !input.signatureBase64) {
    return { valid: false, reason: 'missing_envelope_fields' }
  }
  const scopeFarmId = input.farmId && Number.isSafeInteger(input.farmId) && input.farmId > 0 ? input.farmId : 0
  const pub = input.publicKeyPem ?? slsaKeys(scopeFarmId).publicKeyPem
  const statementBytes = Buffer.from(input.payloadBase64, 'base64')
  if (statementBytes.length > MAX_SLSA_ARTIFACT_BYTES) {
    return { valid: false, reason: 'payload_too_large' }
  }
  const sigBytes = Buffer.from(input.signatureBase64, 'base64')
  if (sigBytes.length !== 64) {
    return { valid: false, reason: 'invalid_dsse_signature' }
  }
  const pae = buildDssePae(IN_TOTO_PAYLOAD_TYPE, statementBytes)
  let ok = false
  try {
    ok = verify(null, pae, pub, sigBytes)
  }
  catch {
    ok = false
  }
  if (!ok) return { valid: false, reason: 'invalid_dsse_signature' }
  try {
    const parsed = JSON.parse(statementBytes.toString('utf8')) as {
      subject?: Array<{ digest?: { sha256?: string } }>
    }
    const sha = parsed.subject?.[0]?.digest?.sha256
    if (!sha) return { valid: false, reason: 'missing_digest' }
    if (input.expectedContent !== undefined) {
      const actual = createHash('sha256').update(input.expectedContent).digest('hex')
      if (actual !== sha) return { valid: false, subjectSha256: sha, reason: 'artifact_digest_mismatch' }
    }
    return { valid: true, subjectSha256: sha }
  }
  catch {
    return { valid: false, reason: 'malformed_statement' }
  }
}
