import { Buffer } from 'node:buffer'
import { createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, timingSafeEqual, verify } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
import { canonicalJson } from './privacy'

/**
 * Command-and-Control (C2), MAVLink v2 signing, Ed25519 mission/MAT bundles,
 * dual-plane geofence verification, RF spectrum watchdog, and FTS heartbeat.
 */

export interface SignedMissionEnvelope<TPayload = MissionAuthorizationPayload> {
  version: 1
  algorithm: 'ed25519'
  keyId: string
  audience: string
  subject: string
  issuedAt: string
  expiresAt: string
  nonce: string
  payload: TPayload
  signatureBase64Url: string
}

export interface MissionAuthorizationPayload {
  missionType: 'herding' | 'security_verify' | 'survey' | 'prescription_flight'
  farmId: number
  referenceId: number
  aircraftSerial: string
  zoneDigestSha256: string
  maxAltitudeAglM: number
  minStandoffM: number
  authorisedByUserId: number
}

export interface NonceStore {
  consume: (nonce: string, expiresAtMs: number, nowMs?: number) => boolean
}

export class InMemoryNonceStore implements NonceStore {
  private readonly seen = new Map<string, number>()

  consume(nonce: string, expiresAtMs: number, nowMs = Date.now()): boolean {
    for (const [k, exp] of this.seen.entries()) {
      if (exp <= nowMs)
        this.seen.delete(k)
    }
    if (this.seen.has(nonce))
      return false
    this.seen.set(nonce, expiresAtMs)
    return true
  }
}

/**
 * Crash-safe SQLite-backed anti-replay nonce store surviving server restarts.
 */
export class SqliteNonceStore implements NonceStore {
  constructor(private readonly namespace = 'c2_replay_nonces') {}

  consume(nonce: string, expiresAtMs: number, nowMs = Date.now()): boolean {
    const clean = nonce.trim()
    if (!clean || expiresAtMs <= nowMs)
      return false
    const existing = opsKvGet<{ exp: number }>(this.namespace, clean, nowMs)
    if (existing && existing.exp > nowMs)
      return false
    const ttlSeconds = Math.max(1, Math.ceil((expiresAtMs - nowMs) / 1000))
    opsKvSet(this.namespace, clean, { exp: expiresAtMs }, ttlSeconds, nowMs)
    return true
  }
}

export const defaultC2NonceStore = new SqliteNonceStore()

export function generateC2KeyPair(): { publicKeyPem: string, privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

function envelopeBytes<T>(env: Omit<SignedMissionEnvelope<T>, 'signatureBase64Url'>): Buffer {
  return Buffer.from(canonicalJson({
    version: env.version,
    algorithm: env.algorithm,
    keyId: env.keyId,
    audience: env.audience,
    subject: env.subject,
    issuedAt: env.issuedAt,
    expiresAt: env.expiresAt,
    nonce: env.nonce,
    payload: env.payload,
  }), 'utf8')
}

export function signMissionBundle<TPayload = MissionAuthorizationPayload>(
  payload: TPayload,
  privateKeyPem: string,
  options: { keyId: string, audience?: string, subject: string, ttlSeconds?: number, now?: Date, nonce?: string },
): SignedMissionEnvelope<TPayload> {
  const now = options.now ?? new Date()
  const ttl = Math.max(15, Math.min(3600, Math.floor(options.ttlSeconds ?? 900)))
  const body: Omit<SignedMissionEnvelope<TPayload>, 'signatureBase64Url'> = {
    version: 1,
    algorithm: 'ed25519',
    keyId: options.keyId,
    audience: options.audience ?? 'openfarming:c2-dock',
    subject: options.subject,
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl * 1000).toISOString(),
    nonce: options.nonce ?? randomBytes(16).toString('hex'),
    payload,
  }
  const sig = sign(null, envelopeBytes(body), createPrivateKey(privateKeyPem))
  return { ...body, signatureBase64Url: sig.toString('base64url') }
}

export function verifyMissionBundle<TPayload = MissionAuthorizationPayload>(
  envelope: SignedMissionEnvelope<TPayload>,
  publicKeyPem: string,
  options: { expectedAudience?: string, expectedSubject?: string, expectedZoneDigest?: string, now?: Date, nonceStore?: NonceStore } = {},
): { valid: boolean, reason?: string, payload?: TPayload } {
  if (!envelope || envelope.version !== 1 || envelope.algorithm !== 'ed25519')
    return { valid: false, reason: 'Invalid mission bundle format or algorithm.' }
  if (!envelope.nonce || envelope.nonce.length < 16)
    return { valid: false, reason: 'Mission bundle nonce missing.' }
  if (options.expectedAudience && envelope.audience !== options.expectedAudience)
    return { valid: false, reason: 'Mission bundle audience mismatch.' }
  if (options.expectedSubject && envelope.subject !== options.expectedSubject)
    return { valid: false, reason: 'Mission bundle subject mismatch.' }

  const nowMs = (options.now ?? new Date()).getTime()
  const issuedMs = new Date(envelope.issuedAt).getTime()
  const expMs = new Date(envelope.expiresAt).getTime()
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expMs) || expMs <= issuedMs)
    return { valid: false, reason: 'Invalid mission timestamps.' }
  if (nowMs > expMs + 30_000)
    return { valid: false, reason: 'Mission Authorization Token expired.' }
  if (issuedMs > nowMs + 30_000)
    return { valid: false, reason: 'Mission issuedAt is in the future.' }

  let ok = false
  try {
    const sig = Buffer.from(envelope.signatureBase64Url, 'base64url')
    ok = verify(null, envelopeBytes(envelope), createPublicKey(publicKeyPem), sig)
  }
  catch {
    return { valid: false, reason: 'Malformed signature or public key.' }
  }
  if (!ok)
    return { valid: false, reason: 'Ed25519 mission signature verification failed.' }

  if (options.expectedZoneDigest) {
    const z = (envelope.payload as Record<string, unknown>)?.zoneDigestSha256
    if (typeof z !== 'string' || z !== options.expectedZoneDigest)
      return { valid: false, reason: 'Mission geofence zoneDigestSha256 does not match registered property boundary.' }
  }

  if (options.nonceStore && !options.nonceStore.consume(envelope.nonce, expMs, nowMs))
    return { valid: false, reason: 'Mission Authorization Token replay detected.' }

  return { valid: true, payload: envelope.payload }
}

/**
 * Dual-plane geofence lock: verifies both the flight-controller NVRAM polygon
 * digest AND the companion-computer polygon digest match the holding's signed
 * registered `PerimeterZone` digest before arming.
 */
export function verifyDualPlaneGeofence(input: {
  registeredZoneDigestSha256: string
  flightControllerDigestSha256: string
  companionDigestSha256: string
}): { valid: boolean, reasons: string[] } {
  const reasons: string[] = []
  if (!input.registeredZoneDigestSha256 || input.registeredZoneDigestSha256.length !== 64)
    reasons.push('Registered property-line zone digest is missing or invalid.')
  if (input.flightControllerDigestSha256 !== input.registeredZoneDigestSha256)
    reasons.push('Flight controller hardware geofence digest does not match holding boundary.')
  if (input.companionDigestSha256 !== input.registeredZoneDigestSha256)
    reasons.push('Companion computer geofence digest does not match holding boundary.')
  return { valid: reasons.length === 0, reasons }
}

/**
 * MAVLink v2 link-signing + monotonic 48-bit timestamp anti-replay check.
 * Rejects unsigned MAVLink v1 frames and replayed or out-of-window frames.
 */
export function signMavlinkV2Frame(input: {
  linkId: number
  timestamp10Us: number
  payloadBytes: Uint8Array
  secretKey: string
}): string {
  const header = `${input.linkId}:${input.timestamp10Us}:`
  return createHmac('sha256', input.secretKey)
    .update(header)
    .update(input.payloadBytes)
    .digest('hex')
    .slice(0, 12) // MAVLink v2 uses 48-bit (6-byte / 12-hex) truncated signature
}

export function verifyMavlinkV2Frame(input: {
  protocolVersion: 1 | 2
  linkId: number
  timestamp10Us: number
  lastAcceptedTimestamp10Us: number
  payloadBytes: Uint8Array
  signatureHex: string
  secretKey: string
}): { valid: boolean, reason?: string } {
  if (input.protocolVersion !== 2)
    return { valid: false, reason: 'Unsigned MAVLink v1 frames are rejected; MAVLink v2 signing is mandatory.' }
  if (!Number.isSafeInteger(input.timestamp10Us) || input.timestamp10Us <= input.lastAcceptedTimestamp10Us)
    return { valid: false, reason: 'MAVLink v2 monotonic timestamp regression (possible replay attack).' }
  if (!input.signatureHex || input.signatureHex.length !== 12)
    return { valid: false, reason: 'Missing or malformed 48-bit MAVLink v2 signature.' }

  const expected = signMavlinkV2Frame(input)
  const a = Buffer.from(input.signatureHex.toLowerCase(), 'utf8')
  const b = Buffer.from(expected.toLowerCase(), 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { valid: false, reason: 'MAVLink v2 HMAC signature mismatch.' }

  return { valid: true }
}

export interface RfLinkHealthInput {
  wireguardPrimaryUp: boolean
  wireguardBackupSimUp: boolean
  outOfBandLorawanKillReady: boolean
  /** Current noise floor rise above site baseline (dB). */
  noiseFloorRiseDb: number
  /** Any MAVLink heartbeat received from an unregistered system ID. */
  unexpectedGcsSystemIds?: number[]
  /** Milliseconds since last signed heartbeat from companion computer to flight controller. */
  companionHeartbeatAgeMs: number
}

export interface RfLinkHealthVerdict {
  flightPermitted: boolean
  triggerFtsReturn: boolean
  jammingSuspected: boolean
  rogueGcsDetected: boolean
  reasons: string[]
}

export function assessRfLinkHealth(input: RfLinkHealthInput): RfLinkHealthVerdict {
  const reasons: string[] = []
  let jammingSuspected = false
  let rogueGcsDetected = false
  let triggerFtsReturn = false

  if (!input.wireguardPrimaryUp && !input.wireguardBackupSimUp)
    reasons.push('Both primary and backup SIM WireGuard mTLS C2 tunnels are down.')
  if (!input.outOfBandLorawanKillReady)
    reasons.push('Out-of-band LoRaWAN hardware emergency recall/kill link is unavailable.')
  if (input.noiseFloorRiseDb >= 15) {
    jammingSuspected = true
    reasons.push(`RF noise floor spiked +${input.noiseFloorRiseDb.toFixed(1)} dB above baseline (possible jamming).`)
  }
  if (input.unexpectedGcsSystemIds && input.unexpectedGcsSystemIds.length > 0) {
    rogueGcsDetected = true
    reasons.push(`Unauthorized MAVLink GCS heartbeat(s) detected from system ID(s): ${input.unexpectedGcsSystemIds.join(', ')}.`)
  }
  if (input.companionHeartbeatAgeMs > 2000) {
    triggerFtsReturn = true
    reasons.push(`Companion computer heartbeat lost for ${input.companionHeartbeatAgeMs} ms (> 2000 ms FTS watchdog); revoking offboard control and executing RTL.`)
  }

  const flightPermitted = (input.wireguardPrimaryUp || input.wireguardBackupSimUp)
    && input.outOfBandLorawanKillReady
    && !jammingSuspected
    && !rogueGcsDetected
    && !triggerFtsReturn

  return {
    flightPermitted,
    triggerFtsReturn,
    jammingSuspected,
    rogueGcsDetected,
    reasons,
  }
}
