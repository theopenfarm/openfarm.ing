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
const MIN_REQUIRED_VERSION = '2.2.0'

function compareSemver(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/i, '').split('-')[0]?.split('.').map(n => Number.parseInt(n, 10) || 0) ?? [0, 0, 0]
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0)
      return d > 0 ? 1 : -1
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
): { takeoffPermitted: boolean, reasons: string[] } {
  const reasons: string[] = []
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

  if (REVOKED_CVE_VERSIONS.has(manifest.version))
    reasons.push(`Firmware ${manifest.version} is revoked by CVE blocklist; OTA patch required before flight.`)

  const floor = options.minVersion ?? MIN_REQUIRED_VERSION
  if (compareSemver(manifest.version, floor) < 0)
    reasons.push(`Firmware ${manifest.version} is below minimum security floor ${floor}.`)

  return { takeoffPermitted: reasons.length === 0, reasons }
}
