import { log } from '@stacksjs/logging'
import { Buffer } from 'node:buffer'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { opsKvGet, opsKvSetIfAbsent } from '../sqlite-kv'
import { isProductionEnv, openPrivateKeyPem, sealPrivateKeyPem } from './key-material'
import { pemFromEnv } from './pem-env'

/**
 * EU Cyber Resilience Act (CRA) CycloneDX v1.5 SBOM Builder &
 * Ed25519 in-toto / SLSA v1.0 Build Provenance Attestations (DSSE PAE v1).
 */

export interface CycloneDxComponent {
  type: 'library'
  'bom-ref': string
  name: string
  version: string
  purl: string
  /** The registry's integrity hash, as the lockfile pins it. */
  hashes?: Array<{ alg: 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512', content: string }>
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

/** One `packages` entry of `bun.lock`: `[name@version, registry, metadata, integrity]`. */
type LockedPackage = [string, string, { dependencies?: Record<string, string>, optionalDependencies?: Record<string, string>, peerDependencies?: Record<string, string> }?, string?]

interface BunLockfile {
  workspaces?: Record<string, { dependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }>
  packages?: Record<string, LockedPackage>
}

const INTEGRITY_ALGORITHMS = { sha1: 'SHA-1', sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' } as const

function purlFor(name: string, version: string): string {
  // A scope is the purl namespace, its @ percent-encoded.
  const path = name.startsWith('@') ? `%40${name.slice(1)}` : name
  return `pkg:npm/${path}@${encodeURIComponent(version)}`
}

function componentFor(name: string, version: string, integrity?: string): CycloneDxComponent {
  const purl = purlFor(name, version)
  const component: CycloneDxComponent = { 'type': 'library', 'bom-ref': purl, name, version, purl }
  const match = /^(sha1|sha256|sha384|sha512)-(.+)$/.exec(integrity ?? '')
  if (match)
    component.hashes = [{ alg: INTEGRITY_ALGORITHMS[match[1] as keyof typeof INTEGRITY_ALGORITHMS], content: Buffer.from(match[2]!, 'base64').toString('hex') }]
  return component
}

/** The package names a lockfile key is made of: `a/@scope/b` is `a` then `@scope/b`. */
function keySegments(key: string): string[] {
  const parts = key.split('/')
  const segments: string[] = []
  for (let i = 0; i < parts.length; i++)
    segments.push(parts[i]!.startsWith('@') ? `${parts[i]}/${parts[++i]}` : parts[i]!)
  return segments
}

/**
 * Where `dependency`, required by the package at `fromKey`, was installed.
 *
 * Bun hoists a package to its own name and nests a second version under the
 * path of the package that needed it (`parent/dependency`), so the nearest
 * nesting wins, as it does for Node's resolution through node_modules.
 */
function resolveLockKey(packages: Record<string, LockedPackage>, fromKey: string, dependency: string): string | null {
  const segments = fromKey ? keySegments(fromKey) : []
  for (let depth = segments.length; depth > 0; depth--) {
    const nested = `${segments.slice(0, depth).join('/')}/${dependency}`
    if (packages[nested])
      return nested
  }
  return packages[dependency] ? dependency : null
}

/**
 * Every package the application runs on, at the version installed.
 *
 * Read from `bun.lock`: the root's runtime dependencies and everything they
 * pull in, with the registry's integrity hash. Development tooling is left
 * out, since it does not ship. Null when there is no lockfile to read.
 */
function lockedRuntimeComponents(rootDir: string): CycloneDxComponent[] | null {
  let lock: BunLockfile
  try {
    lock = Bun.JSONC.parse(readFileSync(join(rootDir, 'bun.lock'), 'utf8')) as BunLockfile
  }
  catch {
    return null
  }
  const packages = lock.packages ?? {}
  const root = lock.workspaces?.[''] ?? {}
  const queue: Array<[string, string]> = Object.keys({ ...root.dependencies, ...root.optionalDependencies }).map(name => ['', name])
  const visited = new Set<string>()
  const components = new Map<string, CycloneDxComponent>()

  while (queue.length > 0) {
    const [fromKey, dependency] = queue.shift()!
    const key = resolveLockKey(packages, fromKey, dependency)
    if (!key || visited.has(key))
      continue
    visited.add(key)
    const [spec, , meta, integrity] = packages[key]!
    // `name@version`, where a scoped name has its own leading @.
    const at = spec.lastIndexOf('@')
    const name = spec.slice(0, at)
    const version = spec.slice(at + 1)
    const component = componentFor(name, version, integrity)
    components.set(component['bom-ref'], component)
    // Peers are installed alongside, so they ship too; an absent optional one simply does not resolve.
    for (const next of Object.keys({ ...meta?.dependencies, ...meta?.optionalDependencies, ...meta?.peerDependencies }))
      queue.push([key, next])
  }

  return [...components.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

/** Without a lockfile: the declared runtime dependencies, at the version each range names. */
function declaredComponents(dependencies: Record<string, string>): CycloneDxComponent[] {
  return Object.keys(dependencies)
    .sort()
    .map(name => componentFor(name, String(dependencies[name] ?? '0.0.0').replace(/^[\^~>=<\s]+/, '') || '0.0.0'))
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
  catch (error) {
    log.warn(`[sbom] package.json could not be read, so the project name and version are missing: ${error instanceof Error ? error.message : String(error)}`)
  }

  const components = lockedRuntimeComponents(rootDir) ?? declaredComponents(pkg.dependencies ?? {})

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
  const envPriv = pemFromEnv('SLSA_SIGNING_PRIVATE_KEY_PEM')
  if (farmId === 0 && envPriv) {
    const privKey = createPrivateKey(envPriv)
    const pubKey = createPublicKey(privKey)
    return {
      privateKeyPem: privKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: pubKey.export({ type: 'spki', format: 'pem' }).toString(),
    }
  }

  // The platform's attestations claim to come from the release pipeline, so
  // in production their key is the configured one, never one this server
  // made up and kept in its own database.
  if (farmId === 0 && isProductionEnv())
    throw new Error('SLSA_SIGNING_PRIVATE_KEY_PEM is required in production to sign platform attestations.')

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
}): { valid: boolean, subjectSha256?: string, contentChecked?: boolean, reason?: string } {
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
    // Without the artifact only the signature was checked, not that it is about this file.
    return { valid: true, subjectSha256: sha, contentChecked: input.expectedContent !== undefined }
  }
  catch {
    return { valid: false, reason: 'malformed_statement' }
  }
}
