import { Buffer } from 'node:buffer'
import { createPrivateKey, randomBytes, scrypt, scryptSync, sign, timingSafeEqual } from 'node:crypto'
import type { SecurityMode } from './modes'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
import { canonicalJson, sha256Hex } from './privacy'

/**
 * Operational resilience, Island Mode offline sync, guaranteed-ACK escalation
 * ladder, silent duress/coercion mode, and weekly silent Readiness Drills.
 */

// ---------------------------------------------------------------------------
// 1. Silent Duress / Coercion Code (#43)
// ---------------------------------------------------------------------------

const SCRYPT_N = 16_384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LEN = 32
const MAX_SALT_LEN = 64
const DUMMY_SALT = '00000000000000000000000000000000'
const DUMMY_KEY = Buffer.alloc(KEY_LEN)
const NS_DURESS_PINS = 'security:duress_pins'

export interface HoldingDuressPins {
  primaryHash: string
  duressHash: string | null
  updatedAt: string
}

export function setHoldingDuressPins(
  farmId: number,
  pins: { primaryHash: string, duressHash?: string | null },
): HoldingDuressPins {
  const record: HoldingDuressPins = {
    primaryHash: pins.primaryHash,
    duressHash: pins.duressHash ?? null,
    updatedAt: new Date().toISOString(),
  }
  opsKvSet(NS_DURESS_PINS, String(farmId), record)
  return record
}

export function getHoldingDuressPins(farmId: number): HoldingDuressPins | null {
  return opsKvGet<HoldingDuressPins>(NS_DURESS_PINS, String(farmId))
}

export function hashSecurityPin(pin: string, saltHex?: string): string {
  const clean = String(pin ?? '').trim()
  if (!clean)
    throw new Error('Security PIN cannot be empty.')
  const salt = (saltHex ?? randomBytes(16).toString('hex')).slice(0, MAX_SALT_LEN)
  const derived = scryptSync(clean, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
  return `scrypt$${salt}$${derived.toString('hex')}`
}

function parsePinHash(encoded: string | null | undefined): { salt: string, expected: Buffer, okFormat: boolean } {
  if (typeof encoded === 'string') {
    const parts = encoded.split('$')
    if (
      parts.length === 3
      && parts[0] === 'scrypt'
      && parts[1]
      && parts[1].length <= MAX_SALT_LEN
      && parts[2]
      && /^[0-9a-f]{64}$/i.test(parts[2])
    ) {
      const buf = Buffer.from(parts[2], 'hex')
      if (buf.length === KEY_LEN)
        return { salt: parts[1], expected: buf, okFormat: true }
    }
  }
  return { salt: DUMMY_SALT, expected: DUMMY_KEY, okFormat: false }
}

function checkPinHash(pin: string, encoded: string | null | undefined): boolean {
  const { salt, expected, okFormat } = parsePinHash(encoded)
  const actual = scryptSync(pin, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
  return timingSafeEqual(actual, expected) && okFormat
}

async function checkPinHashAsync(pin: string, encoded: string | null | undefined): Promise<boolean> {
  const { salt, expected, okFormat } = parsePinHash(encoded)
  const actual = await new Promise<Buffer>((resolve, reject) => {
    scrypt(pin, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (err, derivedKey) => {
      if (err) reject(err)
      else resolve(derivedKey)
    })
  })
  return actual.length === expected.length && timingSafeEqual(actual, expected) && okFormat
}

export function verifyArmingCode(
  inputPin: string,
  hashes: { primaryHash: string, duressHash?: string | null },
): { matched: 'primary' | 'duress' | 'none' } {
  const clean = String(inputPin ?? '').trim()
  if (!clean)
    return { matched: 'none' }
  const isPrimary = checkPinHash(clean, hashes.primaryHash)
  const isDuress = checkPinHash(clean, hashes.duressHash)
  if (isPrimary)
    return { matched: 'primary' }
  if (isDuress)
    return { matched: 'duress' }
  return { matched: 'none' }
}

export async function verifyArmingCodeAsync(
  inputPin: string,
  hashes: { primaryHash: string, duressHash?: string | null },
): Promise<{ matched: 'primary' | 'duress' | 'none' }> {
  const clean = String(inputPin ?? '').trim()
  if (!clean || clean.length > 64)
    return { matched: 'none' }
  const [isPrimary, isDuress] = await Promise.all([
    checkPinHashAsync(clean, hashes.primaryHash),
    checkPinHashAsync(clean, hashes.duressHash),
  ])
  if (isPrimary)
    return { matched: 'primary' }
  if (isDuress)
    return { matched: 'duress' }
  return { matched: 'none' }
}

// ---------------------------------------------------------------------------
// 2. Guaranteed-ACK Multi-Path Escalation Ladder (#42)
// ---------------------------------------------------------------------------

export interface FarmEscalationRung {
  id: string
  channel: 'critical_push' | 'sms' | 'voice_call' | 'backup_contact' | 'lorawan_relay' | 'control_room'
  delaySeconds: number
  target: string
}

export interface FarmEscalationState {
  incidentId: number
  createdAt: string
  dispatchedIds: string[]
  acknowledgedBy?: string
  acknowledgedAt?: string
  ackReceiptSha256?: string
}

export function createFarmEscalationLadder(targets: {
  farmerPushId: string
  farmerPhone: string
  backupPhone?: string | null
  lorawanNeighbourRelay?: string | null
  controlRoomProvider?: string | null
}): FarmEscalationRung[] {
  const rungs: FarmEscalationRung[] = [
    { id: 'r1-push', channel: 'critical_push', delaySeconds: 0, target: targets.farmerPushId },
    { id: 'r2-sms', channel: 'sms', delaySeconds: 45, target: targets.farmerPhone },
    { id: 'r3-voice', channel: 'voice_call', delaySeconds: 90, target: targets.farmerPhone },
  ]
  if (targets.backupPhone)
    rungs.push({ id: 'r4-backup', channel: 'backup_contact', delaySeconds: 150, target: targets.backupPhone })
  if (targets.lorawanNeighbourRelay)
    rungs.push({ id: 'r5-lora', channel: 'lorawan_relay', delaySeconds: 180, target: targets.lorawanNeighbourRelay })
  if (targets.controlRoomProvider)
    rungs.push({ id: 'r6-nsl', channel: 'control_room', delaySeconds: 210, target: targets.controlRoomProvider })
  return rungs
}

export function advanceFarmEscalation(
  rungs: readonly FarmEscalationRung[],
  state: FarmEscalationState,
  now = new Date(),
): { due: FarmEscalationRung[], nextState: FarmEscalationState } {
  if (state.acknowledgedAt)
    return { due: [], nextState: state }
  const startMs = new Date(state.createdAt).getTime()
  const sent = new Set(state.dispatchedIds)
  const due = rungs.filter(r => !sent.has(r.id) && now.getTime() >= startMs + r.delaySeconds * 1000)
  return {
    due,
    nextState: {
      ...state,
      dispatchedIds: [...state.dispatchedIds, ...due.map(d => d.id)],
    },
  }
}

export function acknowledgeFarmEscalation(state: FarmEscalationState, actorId: string, now = new Date()): FarmEscalationState {
  const acknowledgedAt = now.toISOString()
  const ackReceiptSha256 = sha256Hex(canonicalJson({ incidentId: state.incidentId, actorId, acknowledgedAt, dispatched: state.dispatchedIds }))
  return { ...state, acknowledgedBy: actorId, acknowledgedAt, ackReceiptSha256 }
}

// ---------------------------------------------------------------------------
// 3. Offline "Island Mode" Signed Edge Snapshot (#41)
// ---------------------------------------------------------------------------

export interface IslandModeSnapshot {
  version: 1
  farmId: number
  mode: SecurityMode
  zoneDigestSha256: string
  retentionHours: number
  activePresences: Array<{ label: string, kind: string, identifier: string, gateScope: string, validUntil: string }>
  generatedAt: string
  expiresAt: string
  snapshotSha256: string
  signatureBase64Url?: string
}

export function buildIslandModeSnapshot(
  input: Omit<IslandModeSnapshot, 'version' | 'generatedAt' | 'expiresAt' | 'snapshotSha256' | 'signatureBase64Url'>,
  options: { ttlHours?: number, privateKeyPem?: string, now?: Date } = {},
): IslandModeSnapshot {
  const now = options.now ?? new Date()
  const ttlHours = Math.max(1, Math.min(168, options.ttlHours ?? 24))
  const body = {
    version: 1 as const,
    ...input,
    generatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlHours * 3_600_000).toISOString(),
  }
  const snapshotSha256 = sha256Hex(canonicalJson(body))
  const signatureBase64Url = options.privateKeyPem
    ? sign(null, Buffer.from(`openfarm.ing:island-snapshot:v1:${snapshotSha256}`, 'utf8'), createPrivateKey(options.privateKeyPem)).toString('base64url')
    : undefined

  return {
    ...body,
    snapshotSha256,
    ...(signatureBase64Url ? { signatureBase64Url } : {}),
  }
}

// ---------------------------------------------------------------------------
// 4. Weekly Silent Readiness / Chaos Drill (#46)
// ---------------------------------------------------------------------------

export interface ReadinessDrillInput {
  upsBatteryPercent: number
  secondarySimHealthy: boolean
  outOfBandLorawanHealthy: boolean
  fenceVoltageKv: number | null
  privacyMaskDigestValid: boolean
  soraExpiresAt: string | null
  gdprSignageVerified: boolean
  tpmAttestationValid: boolean
  otaSignatureValid: boolean
  now?: Date
}

export interface ReadinessDrillReport {
  score: number
  status: 'ready' | 'degraded' | 'action_required'
  checks: Array<{ id: string, label: string, pass: boolean, detail: string }>
  ranAt: string
}

export function runSecurityReadinessDrill(input: ReadinessDrillInput): ReadinessDrillReport {
  const now = input.now ?? new Date()
  const soraDaysLeft = input.soraExpiresAt
    ? Math.floor((new Date(input.soraExpiresAt).getTime() - now.getTime()) / 86_400_000)
    : -1

  const checks = [
    {
      id: 'ups',
      label: 'Dock LiFePO4 UPS reserve',
      pass: input.upsBatteryPercent >= 80,
      detail: `UPS charge at ${input.upsBatteryPercent}% (min 80% for storm ride-through).`,
    },
    {
      id: 'failover_comms',
      label: 'Dual-SIM LTE & LoRaWAN kill-link failover',
      pass: input.secondarySimHealthy && input.outOfBandLorawanHealthy,
      detail: input.secondarySimHealthy && input.outOfBandLorawanHealthy
        ? 'Secondary SIM tunnel and out-of-band LoRaWAN recall verified.'
        : 'Backup cellular SIM or LoRaWAN out-of-band link failed silent probe.',
    },
    {
      id: 'fence',
      label: 'Electric fence loop baseline',
      pass: input.fenceVoltageKv === null || input.fenceVoltageKv >= 4.0,
      detail: input.fenceVoltageKv === null
        ? 'No electric fence energiser paired.'
        : `Fence voltage reading ${input.fenceVoltageKv.toFixed(1)} kV (floor 4.0 kV).`,
    },
    {
      id: 'privacy_mask',
      label: 'Property-line & GDPR privacy mask digest',
      pass: input.privacyMaskDigestValid && input.gdprSignageVerified,
      detail: input.privacyMaskDigestValid && input.gdprSignageVerified
        ? 'Signed mask digest and BDSG sec. 4 entrance signage confirmed.'
        : 'Privacy mask digest mismatch or signage check pending.',
    },
    {
      id: 'sora_permit',
      label: 'EASA SORA night aviation permit',
      pass: soraDaysLeft >= 30,
      detail: soraDaysLeft >= 30
        ? `SORA permit valid (${soraDaysLeft} days remaining).`
        : soraDaysLeft >= 0
          ? `SORA permit expires in ${soraDaysLeft} days; renew immediately.`
          : 'SORA night permit missing or expired.',
    },
    {
      id: 'tpm_ota',
      label: 'TPM2 measured boot & EU CRA signed OTA',
      pass: input.tpmAttestationValid && input.otaSignatureValid,
      detail: input.tpmAttestationValid && input.otaSignatureValid
        ? 'Edge hardware attestation and signed A/B firmware image verified.'
        : 'Hardware TPM2 attestation or OTA signature verification failed.',
    },
  ]

  const passed = checks.filter(c => c.pass).length
  const score = Math.round((passed / checks.length) * 100)
  const status = score === 100 ? 'ready' : score >= 65 ? 'degraded' : 'action_required'

  return {
    score,
    status,
    checks,
    ranAt: now.toISOString(),
  }
}
