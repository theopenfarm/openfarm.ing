import { Buffer } from 'node:buffer'
import { createHash, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * EU Cyber Resilience Act (CRA) CycloneDX v1.5 SBOM Builder &
 * Ed25519 in-toto / SLSA v1.0 Build Provenance Attestations.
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

export function buildProjectCycloneDxSbom(rootDir = process.cwd()): HoldingSbomDocument {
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
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      component: {
        type: 'application',
        name: pkg.name ?? 'openfarm.ing',
        version: pkg.version ?? '1.0.0',
      },
    },
    components,
    digestSha256,
  }
}

let cachedSlsaKeys: { publicKeyPem: string, privateKeyPem: string } | null = null
function slsaKeys() {
  if (!cachedSlsaKeys) {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    cachedSlsaKeys = {
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    }
  }
  return cachedSlsaKeys
}

export function attestArtifactSlsa(input: {
  artifactName: string
  artifactContent: string | Uint8Array
  gitCommitSha: string
  builderId?: string
}): {
  payloadType: 'application/vnd.in-toto+json'
  payloadBase64: string
  signatureBase64: string
  subjectSha256: string
  publicKeyPem: string
} {
  const keys = slsaKeys()
  const subjectSha256 = createHash('sha256').update(input.artifactContent).digest('hex')
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: input.artifactName, digest: { sha256: subjectSha256 } }],
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        buildType: 'https://openfarm.ing/slsa/v1',
        externalParameters: { gitCommitSha: input.gitCommitSha },
      },
      runDetails: {
        builder: { id: input.builderId ?? 'https://github.com/theopenfarm/openfarm.ing/actions' },
        metadata: { finishedOn: new Date().toISOString() },
      },
    },
  }
  const payloadBase64 = Buffer.from(JSON.stringify(statement), 'utf8').toString('base64')
  const pae = `DSSEv1 28 application/vnd.in-toto+json ${Buffer.byteLength(payloadBase64)} ${payloadBase64}`
  const signatureBase64 = sign(null, Buffer.from(pae, 'utf8'), keys.privateKeyPem).toString('base64')
  return {
    payloadType: 'application/vnd.in-toto+json',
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
  expectedContent?: string | Uint8Array
}): { valid: boolean, subjectSha256?: string, reason?: string } {
  const pub = input.publicKeyPem ?? slsaKeys().publicKeyPem
  const pae = `DSSEv1 28 application/vnd.in-toto+json ${Buffer.byteLength(input.payloadBase64)} ${input.payloadBase64}`
  let ok = false
  try {
    ok = verify(null, Buffer.from(pae, 'utf8'), pub, Buffer.from(input.signatureBase64, 'base64'))
  }
  catch {
    ok = false
  }
  if (!ok) return { valid: false, reason: 'invalid_dsse_signature' }
  try {
    const parsed = JSON.parse(Buffer.from(input.payloadBase64, 'base64').toString('utf8')) as {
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
