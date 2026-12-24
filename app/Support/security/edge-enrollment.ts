import { Buffer } from 'node:buffer'
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import { opsKvDelete, opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { appendHoldingKeyTransparency } from './shamir-key-transparency'

/**
 * Zero-Trust Edge Hardware Onboarding & Dual-Key Rotation (SQLite-backed).
 *
 * Replaces static shared secrets on field docks, OFR-1 rovers, weather stations,
 * and thermal camera nodes with single-use `of_boot_...` bootstrap tokens,
 * Ed25519 challenge-response proof of possession, SPKI SHA-256 fingerprint
 * pinning, dual-key grace-window rotation, and immediate revocation.
 */

export const EDGE_DEVICE_CLASSES = ['dock_v2', 'ofr1_rover', 'thermal_cam', 'weather_station', 'silo_sensor'] as const
export type EdgeDeviceClass = typeof EDGE_DEVICE_CLASSES[number]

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
/**
 * Which holding each active device key belongs to, by its fingerprint. A key
 * proves the device itself, so it can sit in one holding at a time; a device
 * name, which proves nothing, is only unique within its holding.
 */
const KEY_OWNER_NS = 'edge_enroll_key_owner'
const MAX_DEVICES_PER_FARM = 100

function scopedDeviceKey(farmId: number, deviceId: string): string {
  return `farm:${farmId}:${deviceId}`
}

export function getEnrolledDevice(farmId: number, deviceId: string, nowMs = Date.now()): EnrolledEdgeDevice | null {
  const cleanId = String(deviceId ?? '').trim()
  if (!cleanId) return null
  const scoped = opsKvGet<EnrolledEdgeDevice>(DEV_NS, scopedDeviceKey(farmId, cleanId), nowMs)
  if (scoped) return scoped
  const legacy = opsKvGet<EnrolledEdgeDevice>(DEV_NS, cleanId, nowMs)
  return legacy && legacy.farmId === farmId ? legacy : null
}

/** Free a key for enrolment elsewhere, if this device of this holding holds it. */
function releaseKeyOwnership(fingerprint: string, farmId: number, deviceId: string, nowMs: number): void {
  const owner = opsKvGet<{ farmId: number, deviceId: string }>(KEY_OWNER_NS, fingerprint, nowMs)
  if (owner && owner.farmId === farmId && owner.deviceId === deviceId)
    opsKvDelete(KEY_OWNER_NS, fingerprint)
}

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
  /** Who asked for it, so it ends when that person leaves the holding. */
  issuedByUserId?: number | null
}): EdgeBootstrapToken {
  if (!EDGE_DEVICE_CLASSES.includes(input.deviceClass)) {
    throw new RangeError(`Unsupported edge deviceClass "${String(input.deviceClass)}"`)
  }
  const nowMs = input.nowMs !== undefined && Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  const rawTtl = input.ttlSeconds
  const ttl = typeof rawTtl === 'number' && Number.isFinite(rawTtl)
    ? Math.max(60, Math.min(3600, Math.floor(rawTtl)))
    : 900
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
  opsKvSet(BOOT_NS, tokenHash, { ...stored, issuedByUserId: input.issuedByUserId ?? null }, ttl, nowMs)
  return { token, ...stored }
}

/** End the unused bootstrap tokens this person was given for a holding. Answers how many. */
export function revokeEdgeBootstrapTokens(farmId: number, userId: number, nowMs = Date.now()): number {
  return opsKvList<{ farmId: number, issuedByUserId?: number | null }>(BOOT_NS, nowMs)
    .filter(row => row.value.farmId === farmId && row.value.issuedByUserId === userId && opsKvDelete(BOOT_NS, row.key))
    .length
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
  const deviceId = String(input.deviceId ?? '').trim()
  if (!/^[a-zA-Z0-9._:-]{3,80}$/.test(deviceId))
    return { ok: false, reason: 'invalid_device_id' }

  const cleanToken = String(input.bootstrapToken ?? '').trim()
  const tokenHash = createHash('sha256').update(cleanToken).digest('hex')

  // Verify asymmetric proof-of-possession before acquiring SQLite write lock.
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

  const outcome = opsKvTransaction((): { ok: true, device: EnrolledEdgeDevice } | { ok: false, reason: string } => {
    const boot = opsKvGet<{
      tokenHash: string
      farmId: number
      deviceClass: EdgeDeviceClass
      label: string
      expiresAt: string
    }>(BOOT_NS, tokenHash, nowMs)

    if (!boot)
      return { ok: false, reason: 'invalid_or_expired_bootstrap_token' }
    if (!EDGE_DEVICE_CLASSES.includes(boot.deviceClass))
      return { ok: false, reason: 'invalid_device_class' }

    // A revoked device keeps its record, but it no longer takes a place.
    const active = listEdgeDevices(boot.farmId).filter(device => device.status === 'active')
    if (active.length >= MAX_DEVICES_PER_FARM)
      return { ok: false, reason: 'farm_device_limit_reached' }

    const keyOwner = opsKvGet<{ farmId: number, deviceId: string }>(KEY_OWNER_NS, fingerprintSha256, nowMs)
    if (keyOwner && (keyOwner.farmId !== boot.farmId || keyOwner.deviceId !== deviceId))
      return { ok: false, reason: 'device_key_enrolled_elsewhere' }

    const existing = getEnrolledDevice(boot.farmId, deviceId, nowMs)
    if (existing) {
      return {
        ok: false,
        reason: existing.status === 'revoked' ? 'device_id_revoked_cannot_reenroll' : 'device_id_already_enrolled',
      }
    }

    // Atomically burn the single-use bootstrap token inside the same IMMEDIATE transaction.
    if (!opsKvDelete(BOOT_NS, tokenHash))
      return { ok: false, reason: 'bootstrap_token_already_consumed' }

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
    opsKvSet(DEV_NS, scopedDeviceKey(boot.farmId, deviceId), record, null, nowMs)
    opsKvSet(KEY_OWNER_NS, fingerprintSha256, { farmId: boot.farmId, deviceId }, null, nowMs)
    return { ok: true, device: record }
  })

  if (!outcome.ok)
    return outcome

  appendHoldingKeyTransparency({
    farmId: outcome.device.farmId,
    deviceId,
    publicKeyMaterial: fingerprintSha256,
    action: 'register',
    actor: `edge_enroll:${deviceId}`,
  })
  return outcome
}

export function rotateEdgeDeviceKey(
  farmId: number,
  deviceId: string,
  newPublicKeyPem: string,
  graceSeconds = 3600,
  nowMs = Date.now(),
): { ok: true, device: EnrolledEdgeDevice } | { ok: false, reason: string } {
  const current = getEnrolledDevice(farmId, deviceId, nowMs)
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

  const grace = Number.isFinite(graceSeconds) ? Math.max(0, Math.min(86_400, Math.floor(graceSeconds))) : 3600
  const updated: EnrolledEdgeDevice = {
    ...current,
    previousPublicKeyPem: grace > 0 ? current.publicKeyPem : null,
    previousKeyGraceUntil: grace > 0 ? new Date(nowMs + grace * 1000).toISOString() : null,
    publicKeyPem: newPublicKeyPem,
    fingerprintSha256,
    rotatedAt: new Date(nowMs).toISOString(),
  }
  const claimed = opsKvTransaction(() => {
    const keyOwner = opsKvGet<{ farmId: number, deviceId: string }>(KEY_OWNER_NS, fingerprintSha256, nowMs)
    if (keyOwner && (keyOwner.farmId !== farmId || keyOwner.deviceId !== deviceId))
      return false
    opsKvSet(DEV_NS, scopedDeviceKey(farmId, deviceId), updated, null, nowMs)
    releaseKeyOwnership(current.fingerprintSha256, farmId, deviceId, nowMs)
    opsKvSet(KEY_OWNER_NS, fingerprintSha256, { farmId, deviceId }, null, nowMs)
    return true
  })
  if (!claimed)
    return { ok: false, reason: 'device_key_enrolled_elsewhere' }
  const legacy = opsKvGet<EnrolledEdgeDevice>(DEV_NS, deviceId, nowMs)
  if (legacy && legacy.farmId === farmId) {
    opsKvDelete(DEV_NS, deviceId)
  }
  appendHoldingKeyTransparency({
    farmId,
    deviceId,
    publicKeyMaterial: fingerprintSha256,
    action: 'rotate',
    actor: `edge_rotate:${deviceId}`,
  })
  return { ok: true, device: updated }
}

/**
 * Check a signature from a device of `farmId`. A device id means something
 * only within its holding: two holdings may each have a device called
 * `dock-1`, and neither can claim the other's.
 */
export function verifyEdgeDeviceSignature(
  farmId: number,
  deviceId: string,
  payload: string,
  signatureBase64Url: string,
  nowMs = Date.now(),
): { valid: boolean, usedGraceKey?: boolean, reason?: string, device?: EnrolledEdgeDevice } {
  const record = getEnrolledDevice(farmId, deviceId, nowMs)
  if (!record)
    return { valid: false, reason: 'device_not_found' }
  if (record.farmId !== farmId)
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
  const current = getEnrolledDevice(farmId, deviceId, nowMs)
  if (!current || current.farmId !== farmId)
    return false
  releaseKeyOwnership(current.fingerprintSha256, farmId, deviceId, nowMs)
  opsKvSet(DEV_NS, scopedDeviceKey(farmId, deviceId), {
    ...current,
    status: 'revoked',
    previousPublicKeyPem: null,
    previousKeyGraceUntil: null,
    revokedAt: new Date(nowMs).toISOString(),
  } satisfies EnrolledEdgeDevice, null, nowMs)
  const legacy = opsKvGet<EnrolledEdgeDevice>(DEV_NS, deviceId, nowMs)
  if (legacy && legacy.farmId === farmId) {
    opsKvDelete(DEV_NS, deviceId)
  }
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
  // SQL prefix filter prevents cross-tenant full-table scans.
  return opsKvList<EnrolledEdgeDevice>(DEV_NS, Date.now(), false, `farm:${farmId}:`)
    .map(item => item.value)
    .filter(dev => dev.farmId === farmId)
}
