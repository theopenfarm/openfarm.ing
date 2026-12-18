import { Buffer } from 'node:buffer'
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import { opsKvDelete, opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'
import { appendHoldingKeyTransparency } from './shamir-key-transparency'

/**
 * Zero-Trust Edge Hardware Onboarding & Dual-Key Rotation (SQLite-backed).
 *
 * Replaces static shared secrets on field docks, OFR-1 rovers, weather stations,
 * and thermal camera nodes with single-use `of_boot_...` bootstrap tokens,
 * Ed25519 challenge-response proof of possession, SPKI SHA-256 fingerprint
 * pinning, dual-key grace-window rotation, and immediate revocation.
 */

export type EdgeDeviceClass = 'dock_v2' | 'ofr1_rover' | 'thermal_cam' | 'weather_station' | 'silo_sensor'

export interface EdgeBootstrapToken {
  token: string
  tokenHash: string
  farmId: number
  deviceClass: EdgeDeviceClass
  label: string
  expiresAt: string
}

export interface EnrolledEdgeDevice {
  deviceId: string
  farmId: number
  deviceClass: EdgeDeviceClass
  label: string
  status: 'active' | 'revoked'
  publicKeyPem: string
  fingerprintSha256: string
  previousPublicKeyPem: string | null
  previousKeyGraceUntil: string | null
  enrolledAt: string
  rotatedAt: string | null
  revokedAt: string | null
}

const BOOT_NS = 'edge_enroll_boot'
const DEV_NS = 'edge_enroll_dev'

export function computeEdgeKeyFingerprint(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' })
  return createHash('sha256').update(der).digest('hex')
}

export function signEdgeEnrollmentChallenge(
  bootstrapToken: string,
  deviceId: string,
  privateKeyPem: string,
): string {
  const challenge = Buffer.from(`openfarming-edge-enroll:v1:${bootstrapToken}:${deviceId}`, 'utf8')
  return sign(null, challenge, createPrivateKey(privateKeyPem)).toString('base64url')
}

export function signEdgeTelemetry(payload: string, privateKeyPem: string): string {
  return sign(null, Buffer.from(payload, 'utf8'), createPrivateKey(privateKeyPem)).toString('base64url')
}

export function issueEdgeBootstrapToken(input: {
  farmId: number
  deviceClass: EdgeDeviceClass
  label: string
  ttlSeconds?: number
  nowMs?: number
}): EdgeBootstrapToken {
  const nowMs = input.nowMs ?? Date.now()
  const ttl = Math.max(60, Math.min(3600, Math.floor(input.ttlSeconds ?? 900)))
  const token = `of_boot_${randomBytes(24).toString('base64url')}`
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const expiresAt = new Date(nowMs + ttl * 1000).toISOString()

  const stored = {
    tokenHash,
    farmId: input.farmId,
    deviceClass: input.deviceClass,
    label: input.label.trim().slice(0, 120) || 'Field Edge Node',
    expiresAt,
  }
  opsKvSet(BOOT_NS, tokenHash, stored, ttl, nowMs)
  return { token, ...stored }
}

export function enrollEdgeDevice(
  input: {
    bootstrapToken: string
    deviceId: string
    publicKeyPem: string
    challengeSignatureBase64Url: string
  },
  nowMs = Date.now(),
): { ok: true, device: EnrolledEdgeDevice } | { ok: false, reason: string } {
  const deviceId = input.deviceId.trim()
  if (!/^[a-zA-Z0-9._:-]{3,80}$/.test(deviceId))
    return { ok: false, reason: 'invalid_device_id' }

  const cleanToken = input.bootstrapToken.trim()
  const tokenHash = createHash('sha256').update(cleanToken).digest('hex')
  const boot = opsKvGet<{
    tokenHash: string
    farmId: number
    deviceClass: EdgeDeviceClass
    label: string
    expiresAt: string
  }>(BOOT_NS, tokenHash, nowMs)

  if (!boot)
    return { ok: false, reason: 'invalid_or_expired_bootstrap_token' }

  let fingerprintSha256: string
  try {
    const pub = createPublicKey(input.publicKeyPem)
    if (pub.asymmetricKeyType !== 'ed25519')
      return { ok: false, reason: 'unsupported_key_type' }
    const msg = Buffer.from(`openfarming-edge-enroll:v1:${cleanToken}:${deviceId}`, 'utf8')
    const sig = Buffer.from(input.challengeSignatureBase64Url, 'base64url')
    if (!verify(null, msg, pub, sig))
      return { ok: false, reason: 'invalid_csr_signature' }
    fingerprintSha256 = computeEdgeKeyFingerprint(input.publicKeyPem)
  }
  catch {
    return { ok: false, reason: 'invalid_public_key_or_signature' }
  }

  const existing = opsKvGet<EnrolledEdgeDevice>(DEV_NS, deviceId, nowMs)
  if (existing && existing.farmId !== boot.farmId)
    return { ok: false, reason: 'device_id_already_claimed' }

  opsKvDelete(BOOT_NS, tokenHash)

  const record: EnrolledEdgeDevice = {
    deviceId,
    farmId: boot.farmId,
    deviceClass: boot.deviceClass,
    label: boot.label,
    status: 'active',
    publicKeyPem: input.publicKeyPem,
    fingerprintSha256,
    previousPublicKeyPem: null,
    previousKeyGraceUntil: null,
    enrolledAt: new Date(nowMs).toISOString(),
    rotatedAt: null,
    revokedAt: null,
  }
  opsKvSet(DEV_NS, deviceId, record, null, nowMs)
  appendHoldingKeyTransparency({
    farmId: boot.farmId,
    deviceId,
    publicKeyMaterial: fingerprintSha256,
    action: 'register',
    actor: `edge_enroll:${deviceId}`,
  })
  return { ok: true, device: record }
}

export function rotateEdgeDeviceKey(
  farmId: number,
  deviceId: string,
  newPublicKeyPem: string,
  graceSeconds = 3600,
  nowMs = Date.now(),
): { ok: true, device: EnrolledEdgeDevice } | { ok: false, reason: string } {
  const current = opsKvGet<EnrolledEdgeDevice>(DEV_NS, deviceId, nowMs)
  if (!current || current.farmId !== farmId)
    return { ok: false, reason: 'device_not_found' }
  if (current.status !== 'active')
    return { ok: false, reason: 'device_revoked' }

  let fingerprintSha256: string
  try {
    const pub = createPublicKey(newPublicKeyPem)
    if (pub.asymmetricKeyType !== 'ed25519')
      return { ok: false, reason: 'unsupported_key_type' }
    fingerprintSha256 = computeEdgeKeyFingerprint(newPublicKeyPem)
  }
  catch {
    return { ok: false, reason: 'invalid_public_key' }
  }

  const grace = Math.max(0, Math.min(86_400, Math.floor(graceSeconds)))
  const updated: EnrolledEdgeDevice = {
    ...current,
    previousPublicKeyPem: grace > 0 ? current.publicKeyPem : null,
    previousKeyGraceUntil: grace > 0 ? new Date(nowMs + grace * 1000).toISOString() : null,
    publicKeyPem: newPublicKeyPem,
    fingerprintSha256,
    rotatedAt: new Date(nowMs).toISOString(),
  }
  opsKvSet(DEV_NS, deviceId, updated, null, nowMs)
  appendHoldingKeyTransparency({
    farmId,
    deviceId,
    publicKeyMaterial: fingerprintSha256,
    action: 'rotate',
    actor: `edge_rotate:${deviceId}`,
  })
  return { ok: true, device: updated }
}

export function verifyEdgeDeviceSignature(
  deviceId: string,
  payload: string,
  signatureBase64Url: string,
  nowMs = Date.now(),
  expectedFarmId?: number,
): { valid: boolean, usedGraceKey?: boolean, reason?: string, device?: EnrolledEdgeDevice } {
  const record = opsKvGet<EnrolledEdgeDevice>(DEV_NS, deviceId, nowMs)
  if (!record)
    return { valid: false, reason: 'device_not_found' }
  if (expectedFarmId !== undefined && record.farmId !== expectedFarmId)
    return { valid: false, reason: 'device_farm_mismatch' }
  if (record.status !== 'active')
    return { valid: false, reason: 'device_revoked' }

  try {
    const buf = Buffer.from(payload, 'utf8')
    const sig = Buffer.from(signatureBase64Url, 'base64url')
    if (verify(null, buf, createPublicKey(record.publicKeyPem), sig))
      return { valid: true, usedGraceKey: false, device: record }

    if (
      record.previousPublicKeyPem
      && record.previousKeyGraceUntil
      && Date.parse(record.previousKeyGraceUntil) > nowMs
      && verify(null, buf, createPublicKey(record.previousPublicKeyPem), sig)
    ) {
      return { valid: true, usedGraceKey: true, device: record }
    }
    return { valid: false, reason: 'signature_mismatch' }
  }
  catch {
    return { valid: false, reason: 'verification_error' }
  }
}

export function revokeEdgeDevice(farmId: number, deviceId: string, nowMs = Date.now()): boolean {
  const current = opsKvGet<EnrolledEdgeDevice>(DEV_NS, deviceId, nowMs)
  if (!current || current.farmId !== farmId)
    return false
  opsKvSet(DEV_NS, deviceId, {
    ...current,
    status: 'revoked',
    previousPublicKeyPem: null,
    previousKeyGraceUntil: null,
    revokedAt: new Date(nowMs).toISOString(),
  } satisfies EnrolledEdgeDevice, null, nowMs)
  appendHoldingKeyTransparency({
    farmId,
    deviceId,
    publicKeyMaterial: current.fingerprintSha256,
    action: 'revoke',
    actor: `edge_revoke:${deviceId}`,
  })
  return true
}

export function listEdgeDevices(farmId: number): EnrolledEdgeDevice[] {
  return opsKvList<EnrolledEdgeDevice>(DEV_NS)
    .map(item => item.value)
    .filter(dev => dev.farmId === farmId)
}
