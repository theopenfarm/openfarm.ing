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

function normalizeVersion(v: string): string {
  return v.trim().replace(/^v/i, '').split('+')[0]!.toLowerCase()
}

function compareSemver(a: string, b: string): number {
  const split = (v: string) => {
    const clean = v.trim().replace(/^v/i, '').split('+')[0]!
    const dash = clean.indexOf('-')
    const core = (dash === -1 ? clean : clean.slice(0, dash)).split('.').map(n => Number.parseInt(n, 10))
    const pre = dash === -1 ? [] : clean.slice(dash + 1).split('.')
    return { core, pre }
  }
  const pa = split(a)
  const pb = split(b)
  for (let i = 0; i < 3; i++) {
    const av = Number.isFinite(pa.core[i]) ? pa.core[i]! : 0
    const bv = Number.isFinite(pb.core[i]) ? pb.core[i]! : 0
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

  if (REVOKED_CVE_VERSIONS.has(normalizeVersion(manifest.version)))
    reasons.push(`Firmware ${manifest.version} is revoked by CVE blocklist; OTA patch required before flight.`)

  const requestedFloor = options.minVersion?.trim()
  const floor = requestedFloor && compareSemver(requestedFloor, MIN_REQUIRED_VERSION) > 0
    ? requestedFloor
    : MIN_REQUIRED_VERSION
  if (compareSemver(manifest.version, floor) < 0)
    reasons.push(`Firmware ${manifest.version} is below minimum security floor ${floor}.`)

  return { takeoffPermitted: reasons.length === 0, reasons }
}
