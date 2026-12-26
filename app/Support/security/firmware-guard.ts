import { Buffer } from 'node:buffer'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'

/**
 * Edge Firmware & SBOM Attestation Pre-Takeoff Gate.
 *
 * Verifies Ed25519-signed dock/drone/rover firmware manifests against a minimum
 * semver security floor and CVE revocation blocklist before permitting launch.
 */

export interface EdgeFirmwareManifest {
  deviceClass: string
  version: string
  artifactSha256: string
  sbomSha256: string
  releasedAt: string
  keyId: string
  signatureBase64Url: string
}

const REVOKED_CVE_VERSIONS = new Set(['1.0.0', '1.4.2', '2.0.0-rc1'])
export const MIN_REQUIRED_VERSION = '2.2.0'

const STRICT_SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-z-][0-9a-z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-z-][0-9a-z-]*))*))?(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i

interface ParsedSemver {
  core: [number, number, number]
  pre: string[]
  canonical: string
}

function parseStrictSemver(raw: string): ParsedSemver | null {
  if (typeof raw !== 'string')
    return null
  const m = STRICT_SEMVER_RE.exec(raw.trim())
  if (!m)
    return null
  const major = Number(m[1])
  const minor = Number(m[2])
  const patch = Number(m[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch))
    return null
  const preStr = m[4] ? m[4].toLowerCase() : ''
  const pre = preStr ? preStr.split('.') : []
  return {
    core: [major, minor, patch],
    pre,
    canonical: preStr ? `${major}.${minor}.${patch}-${preStr}` : `${major}.${minor}.${patch}`,
  }
}

function compareParsedSemver(pa: ParsedSemver, pb: ParsedSemver): number {
  for (let i = 0; i < 3; i++) {
    const av = pa.core[i]!
    const bv = pb.core[i]!
    if (av !== bv)
      return av > bv ? 1 : -1
  }
  if (pa.pre.length === 0 && pb.pre.length === 0)
    return 0
  if (pa.pre.length === 0)
    return 1
  if (pb.pre.length === 0)
    return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i++) {
    const ai = pa.pre[i]
    const bi = pb.pre[i]
    if (ai === undefined) return -1
    if (bi === undefined) return 1
    const aNum = /^\d+$/.test(ai)
    const bNum = /^\d+$/.test(bi)
    if (aNum && bNum) {
      const d = Number(ai) - Number(bi)
      if (d !== 0) return d > 0 ? 1 : -1
    }
    else if (aNum !== bNum) {
      return aNum ? -1 : 1
    }
    else if (ai !== bi) {
      return ai > bi ? 1 : -1
    }
  }
  return 0
}

function manifestBytes(m: Omit<EdgeFirmwareManifest, 'signatureBase64Url'>): Buffer {
  return Buffer.from(JSON.stringify({
    keyId: m.keyId,
    deviceClass: m.deviceClass,
    version: m.version,
    artifactSha256: m.artifactSha256,
    sbomSha256: m.sbomSha256,
    releasedAt: m.releasedAt,
  }), 'utf8')
}

export function signEdgeFirmwareManifest(
  body: Omit<EdgeFirmwareManifest, 'signatureBase64Url'>,
  privateKeyPem: string,
): EdgeFirmwareManifest {
  const signatureBase64Url = sign(null, manifestBytes(body), createPrivateKey(privateKeyPem)).toString('base64url')
  return { ...body, signatureBase64Url }
}

export function verifyEdgeFirmwarePreTakeoff(
  manifest: EdgeFirmwareManifest,
  publicKeyPem: string,
  options: { expectedDeviceClass?: string, expectedArtifactSha256?: string, minVersion?: string } = {},
): { takeoffPermitted: boolean, reasons: string[], notAssessed: string[] } {
  const reasons: string[] = []
  const notAssessed: string[] = []
  if (!options.expectedArtifactSha256)
    notAssessed.push('expectedArtifactSha256 was not given: the manifest is genuine, but the installed binary was not compared with it.')
  if (!options.expectedDeviceClass)
    notAssessed.push('expectedDeviceClass was not given: whether this firmware is meant for the device was not checked.')
  try {
    const ok = verify(
      null,
      manifestBytes(manifest),
      createPublicKey(publicKeyPem),
      Buffer.from(manifest.signatureBase64Url, 'base64url'),
    )
    if (!ok)
      reasons.push('Ed25519 firmware signature mismatch.')
  }
  catch {
    reasons.push('Invalid firmware public key or signature encoding.')
  }

  if (options.expectedDeviceClass && manifest.deviceClass !== options.expectedDeviceClass)
    reasons.push(`Device class mismatch (${manifest.deviceClass} != ${options.expectedDeviceClass}).`)

  if (options.expectedArtifactSha256 && manifest.artifactSha256.toLowerCase() !== options.expectedArtifactSha256.toLowerCase())
    reasons.push('Measured binary hash differs from signed firmware manifest.')

  const parsedVersion = parseStrictSemver(manifest.version)
  if (!parsedVersion) {
    reasons.push(`Firmware version "${manifest.version}" is not valid SemVer 2.0.`)
    return { takeoffPermitted: false, reasons, notAssessed }
  }

  if (REVOKED_CVE_VERSIONS.has(parsedVersion.canonical))
    reasons.push(`Firmware ${manifest.version} is revoked by CVE blocklist; OTA patch required before flight.`)

  const baselineFloor = parseStrictSemver(MIN_REQUIRED_VERSION)!
  const requestedFloor = options.minVersion ? parseStrictSemver(options.minVersion) : null
  if (options.minVersion && !requestedFloor) {
    reasons.push(`Requested minimum firmware floor "${options.minVersion}" is not valid SemVer 2.0.`)
    return { takeoffPermitted: false, reasons, notAssessed }
  }
  const floor = requestedFloor && compareParsedSemver(requestedFloor, baselineFloor) > 0
    ? requestedFloor
    : baselineFloor
  if (compareParsedSemver(parsedVersion, floor) < 0)
    reasons.push(`Firmware ${manifest.version} is below minimum security floor ${floor.canonical}.`)

  return { takeoffPermitted: reasons.length === 0, reasons, notAssessed }
}
